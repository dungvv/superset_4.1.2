# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.
"""Async generation of dashboard Word/PDF reports for external callers."""

import logging
from datetime import date, datetime, timedelta
from typing import Any, Optional
from zoneinfo import ZoneInfo

from flask import current_app

from superset import security_manager, thumbnail_cache
from superset.extensions import celery_app
from superset.tasks.utils import get_executor
from superset.utils.core import override_user

logger = logging.getLogger(__name__)

# Cached payloads carry a status so a poller can tell "still working" from
# "failed" without a second store.
STATUS_PENDING = "pending"
STATUS_READY = "ready"
STATUS_FAILED = "failed"


def report_cache_prefix(dashboard_id: int, user_id: Optional[int]) -> str:
    """Reports are scoped to the dashboard AND the requesting user.

    The render runs as that user (RLS, permissions), so it must never be served
    to someone else, nor through another dashboard's access check.
    """
    return f"dashboard_report/{dashboard_id}/{user_id}/"


def report_cache_key(
    dashboard_id: int, user_id: Optional[int], digest: str, export_format: str
) -> str:
    return f"{report_cache_prefix(dashboard_id, user_id)}{export_format}/{digest}"


def set_report_state(
    cache_key: str,
    status: str,
    content: Optional[bytes] = None,
    filename: Optional[str] = None,
    error: Optional[str] = None,
) -> None:
    if not thumbnail_cache:
        logger.warning("No thumbnail cache configured, cannot store report state")
        return

    thumbnail_cache.set(
        cache_key,
        {
            "status": status,
            "content": content,
            "filename": filename,
            "error": error,
        },
        timeout=current_app.config.get("WORD_EXPORT_CACHE_TIMEOUT", 3600),
    )


def render_dashboard_report(  # pylint: disable=too-many-arguments
    dashboard: Any,
    dashboard_url: str,
    user: Any,
    export_format: str = "docx",
    template_context: Optional[dict[str, Any]] = None,
    time_grain: str = "",
) -> tuple[bytes, str]:
    """Capture the dashboard as `user`, fill its Word template, return
    (content, filename); content is converted to PDF when export_format is
    "pdf"."""
    # pylint: disable=import-outside-toplevel
    from superset.dashboards.report_context import build_kpi_export_counts
    from superset.dashboards.report_screenshot import capture_dashboard_charts
    from superset.dashboards.word_export import (
        build_default_word_document,
        build_template_word_document,
        is_template_dashboard,
    )
    from superset.utils.pdf import convert_docx_to_pdf

    with override_user(user):
        charts, kpi_statuses = capture_dashboard_charts(dashboard_url, user)
    if not charts:
        raise ValueError(f"No charts captured from {dashboard_url}")

    context = dict(template_context or {})
    # Counts scraped from the rendered DOM, unless the caller supplied them.
    if not context.get("kpi_total"):
        context.update(build_kpi_export_counts(kpi_statuses))

    if is_template_dashboard(
        dashboard.id,
        dashboard.slug,
        dashboard.dashboard_title,
        current_app.config.get("WORD_EXPORT_TEMPLATE_DASHBOARDS", ()),
    ):
        template_by_grain = current_app.config.get(
            "WORD_EXPORT_TEMPLATE_BY_TIME_GRAIN", {}
        )
        default_template = current_app.config.get(
            "WORD_EXPORT_TEMPLATE_PATH", "TMPL_RP.docx"
        )
        template_path = template_by_grain.get(
            time_grain.strip().lower(), default_template
        )
        output = build_template_word_document(charts, template_path, context)
    else:
        output = build_default_word_document(charts, dashboard.dashboard_title)

    base_name = (dashboard.dashboard_title or "Dashboard").replace(" ", "_")
    if export_format == "pdf":
        output = convert_docx_to_pdf(output)
        filename = f"{base_name}_export.pdf"
    else:
        filename = f"{base_name}_export.docx"
    logger.info(
        "Generated %s report for dashboard %s (%d charts)",
        export_format,
        dashboard.id,
        len(charts),
    )
    return output, filename


@celery_app.task(name="generate_dashboard_report", soft_time_limit=1800)
def generate_dashboard_report(  # pylint: disable=too-many-arguments
    dashboard_id: int,
    dashboard_url: str,
    cache_key: str,
    export_format: str = "docx",
    template_context: Optional[dict[str, Any]] = None,
    username: Optional[str] = None,
    time_grain: str = "",
) -> None:
    from superset.models.dashboard import Dashboard  # pylint: disable=C0415

    if not thumbnail_cache:
        logger.warning("No cache set, refusing to generate report")
        return

    try:
        dashboard = Dashboard.get(dashboard_id)
        _, exec_username = get_executor(
            executors=current_app.config["THUMBNAIL_EXECUTORS"],
            model=dashboard,
            current_user=username,
        )
        user = security_manager.find_user(exec_username)
        output, filename = render_dashboard_report(
            dashboard, dashboard_url, user, export_format, template_context, time_grain
        )
        set_report_state(cache_key, STATUS_READY, content=output, filename=filename)
    except Exception as ex:  # pylint: disable=broad-except
        logger.exception("Failed generating dashboard report")
        set_report_state(cache_key, STATUS_FAILED, error=str(ex))


# --- Scheduled dashboard reports e-mailed as PDF (DASHBOARD_REPORT_SCHEDULES) ---


def report_period(time_grain: str, report_day: date) -> tuple[date, date]:
    """(start, end) of the period a report covers, ending on report_day.

    Same bounds as the dashboard's time filter (plugin-chart-time-filter):
    a day report is the month to date, a week the 7 days ending that day.
    """
    grain = (time_grain or "day").strip().lower()
    if grain == "week":
        return report_day - timedelta(days=6), report_day
    return report_day.replace(day=1), report_day


def grain_value(time_grain: str, start: date, end: date) -> str:
    """The time filter's own value for the selection (its `grain_value`)."""
    grain = (time_grain or "day").strip().lower()
    if grain == "week":
        return start.isoformat()
    if grain == "month":
        return f"{start.year}-{start.month:02d}"
    return end.isoformat()


def find_report_schedule(name: str) -> dict[str, Any]:
    for schedule in current_app.config.get("DASHBOARD_REPORT_SCHEDULES", []):
        if schedule.get("name") == name:
            return schedule
    raise ValueError(f"No DASHBOARD_REPORT_SCHEDULES entry named {name!r}")


def _addresses(value: Any) -> list[str]:
    if not value:
        return []
    if isinstance(value, str):
        value = value.replace(";", ",").split(",")
    return [address.strip() for address in value if address and address.strip()]


def send_scheduled_dashboard_report(
    name: str,
    to: Optional[str] = None,
    report_date: Optional[str] = None,
) -> dict[str, Any]:
    """Build the PDF of one DASHBOARD_REPORT_SCHEDULES entry and e-mail it.

    `to`: test run, sent only to these addresses (no cc / bcc), even when
    the schedule is in dry run. Without it the configured recipients get it,
    unless the schedule sets "dry_run": True (PDF built, nothing sent).
    `report_date` (YYYY-MM-DD) overrides "today minus date_offset_days".
    """
    # pylint: disable=import-outside-toplevel
    from superset.dashboards.report_context import build_template_context
    from superset.models.dashboard import Dashboard
    from superset.utils.core import send_email_smtp
    from superset.utils.urls import get_url_path, modify_url_query

    config = current_app.config
    schedule = find_report_schedule(name)
    tz = ZoneInfo(schedule.get("timezone") or "Asia/Ho_Chi_Minh")
    if report_date:
        day = date.fromisoformat(report_date)
    else:
        offset = int(schedule.get("date_offset_days", 1))
        day = datetime.now(tz).date() - timedelta(days=offset)
    time_grain = schedule.get("time_grain", "day")
    start, end = report_period(time_grain, day)

    dashboard = Dashboard.get(str(schedule["dashboard_id"]))
    url_params = {
        "time_grain": time_grain,
        "grain_value": grain_value(time_grain, start, end),
        "current_start_date": start.isoformat(),
        "current_end_date": end.isoformat(),
        **(schedule.get("url_params") or {}),
    }
    dashboard_url = modify_url_query(
        get_url_path("Superset.dashboard", dashboard_id_or_slug=dashboard.id),
        **url_params,
    )
    user = security_manager.find_user(schedule.get("executor") or "admin")
    if user is None:
        raise ValueError(f"Executor user {schedule.get('executor')!r} not found")

    pdf, default_name = render_dashboard_report(
        dashboard,
        dashboard_url,
        user,
        "pdf",
        build_template_context(time_grain, start.isoformat(), end.isoformat()),
        time_grain,
    )
    fields = {
        "date": day,
        "start": start,
        "end": end,
        "report_date": day.strftime("%d/%m/%Y"),
    }
    filename = (schedule.get("filename") or default_name).format(**fields)
    subject = (schedule.get("subject") or name).format(**fields)
    body = (schedule.get("body_html") or "").format(**fields)

    if to:
        recipients, cc, bcc = _addresses(to), [], []
    else:
        recipients = _addresses(schedule.get("recipients"))
        cc = _addresses(schedule.get("cc"))
        bcc = _addresses(schedule.get("bcc"))
    result = {
        "name": name,
        "dashboard_id": dashboard.id,
        "report_date": day.isoformat(),
        "filename": filename,
        "pdf_bytes": len(pdf),
        "to": recipients,
        "cc": cc,
        "bcc": bcc,
        "sent": False,
    }
    if not recipients:
        raise ValueError(f"Report {name!r} has no recipients")
    if not to and schedule.get("dry_run"):
        logger.info("Dry run: dashboard report %s built, not sent", name)
        return result

    send_email_smtp(
        ", ".join(recipients),
        subject,
        body,
        config,
        pdf={filename: pdf},
        cc=", ".join(cc) or None,
        bcc=", ".join(bcc) or None,
    )
    result["sent"] = True
    logger.info(
        "Sent dashboard report %s (%s) to %d recipients",
        name,
        day.isoformat(),
        len(recipients) + len(cc) + len(bcc),
    )
    return result


@celery_app.task(name="send_dashboard_report", soft_time_limit=1800)
def send_dashboard_report(name: str, to: Optional[str] = None) -> dict[str, Any]:
    return send_scheduled_dashboard_report(name, to=to)
