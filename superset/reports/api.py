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
import logging
from typing import Any, Optional

from flask import request, Response
from flask_appbuilder.api import expose, permission_name, protect, rison, safe
from flask_appbuilder.hooks import before_request
from flask_appbuilder.models.sqla.interface import SQLAInterface
from flask_babel import ngettext
from marshmallow import ValidationError

from superset import db, is_feature_enabled
from superset.charts.filters import ChartFilter
from superset.commands.report.create import CreateReportScheduleCommand
from superset.commands.report.delete import DeleteReportScheduleCommand
from superset.commands.report.exceptions import (
    ReportScheduleCreateFailedError,
    ReportScheduleDeleteFailedError,
    ReportScheduleForbiddenError,
    ReportScheduleInvalidError,
    ReportScheduleNotFoundError,
    ReportScheduleUpdateFailedError,
)
from superset.commands.report.update import UpdateReportScheduleCommand
from superset.constants import MODEL_API_RW_METHOD_PERMISSION_MAP, RouteMethod
from superset.dashboards.filters import DashboardAccessFilter
from superset.databases.filters import DatabaseFilter
from superset.exceptions import SupersetException
from superset.extensions import event_logger
from superset.reports.filters import ReportScheduleAllTextFilter, ReportScheduleFilter
from superset.reports.models import ReportSchedule, ReportScheduleType, ReportState
from superset.reports.schemas import (
    get_delete_ids_schema,
    get_slack_channels_schema,
    openapi_spec_methods_override,
    ReportSchedulePostSchema,
    ReportSchedulePutSchema,
)
from superset.utils.slack import get_channels_with_search
from superset.views.base_api import (
    BaseSupersetModelRestApi,
    RelatedFieldFilter,
    requires_json,
    statsd_metrics,
)
from superset.views.filters import BaseFilterRelatedUsers, FilterRelatedOwners

logger = logging.getLogger(__name__)


def _send_now_pending(report: ReportSchedule, window_seconds: int = 1800) -> bool:
    """
    True when a Send now was queued for ``report`` recently and has not run yet.

    The worker drops ``extra.send_now`` when its run ends, so one that is still
    there and recent is waiting in the queue; an old one is a leftover.
    """
    from datetime import datetime

    extra = report.extra if isinstance(report.extra, dict) else {}
    pending = extra.get("send_now") or {}
    requested_at = pending.get("requested_at")
    if not requested_at:
        return False
    try:
        age = (datetime.utcnow() - datetime.fromisoformat(requested_at)).total_seconds()
    except (TypeError, ValueError):
        return False
    return 0 <= age < window_seconds


def _validate_filter_date_column(  # noqa: C901
    report: ReportSchedule, filter_date: Optional[str]
) -> Optional[str]:
    """
    Ensure filter_date is a real temporal column on the report datasource(s).

    Returns an error message, or None when valid.
    """
    column_name = (filter_date or "").strip()
    if not column_name:
        # Dashboards pick each chart's date column from its dataset
        # ("Default datetime"), so the column is optional there.
        if report.dashboard and not report.chart:
            return None
        return "filter_date is required"

    datasources: list[Any] = []
    if report.chart:
        datasource = report.chart.datasource
        if datasource is not None:
            datasources.append(datasource)
    elif report.dashboard:
        datasources.extend(list(report.dashboard.datasources or []))
    else:
        return "Report has no chart or dashboard"

    if not datasources:
        return "Could not resolve datasource for filter_date validation"

    matched_columns: list[Any] = []
    target = column_name.casefold()
    for datasource in datasources:
        columns = getattr(datasource, "columns", None) or []
        for column in columns:
            name = getattr(column, "column_name", None) or ""
            if name.casefold() == target:
                matched_columns.append(column)

    if not matched_columns:
        return f"Column '{column_name}' was not found on the report datasource(s)"

    if not any(bool(getattr(column, "is_dttm", False)) for column in matched_columns):
        return (
            f"Column '{column_name}' is not a date/temporal column "
            f"(is_dttm must be true)"
        )

    return None


class ReportScheduleRestApi(BaseSupersetModelRestApi):
    datamodel = SQLAInterface(ReportSchedule)

    @before_request
    def ensure_alert_reports_enabled(self) -> Optional[Response]:
        if not is_feature_enabled("ALERT_REPORTS"):
            return self.response_404()
        return None

    include_route_methods = RouteMethod.REST_MODEL_VIEW_CRUD_SET | {
        RouteMethod.RELATED,
        "bulk_delete",
        "slack_channels",  # not using RouteMethod since locally defined
        "execute",
    }
    class_permission_name = "ReportSchedule"
    method_permission_name = MODEL_API_RW_METHOD_PERMISSION_MAP
    resource_name = "report"
    allow_browser_login = True

    extra_fields_rel_fields = {
        **BaseSupersetModelRestApi.extra_fields_rel_fields,
        "created_by": ["email", "active"],
    }

    base_filters = [
        ["id", ReportScheduleFilter, lambda: []],
    ]

    show_columns = [
        "id",
        "active",
        "chart.id",
        "chart.slice_name",
        "chart.viz_type",
        "chart.datasource_name",
        "context_markdown",
        "creation_method",
        "crontab",
        "custom_width",
        "dashboard.dashboard_title",
        "dashboard.id",
        "database.database_name",
        "database.id",
        "description",
        "extra",
        "force_screenshot",
        "grace_period",
        "last_eval_dttm",
        "last_state",
        "last_value",
        "last_value_row_json",
        "log_retention",
        "name",
        "owners.first_name",
        "owners.id",
        "owners.last_name",
        "owners.email",
        "recipients.id",
        "recipients.recipient_config_json",
        "recipients.type",
        "report_format",
        "sql",
        "timezone",
        "type",
        "validator_config_json",
        "validator_type",
        "working_timeout",
        "email_subject",
    ]
    show_select_columns = show_columns + [
        "chart.datasource_id",
        "chart.datasource_type",
        "chart.datasource_name",
    ]
    list_columns = [
        "active",
        "changed_by.first_name",
        "changed_by.last_name",
        "changed_on",
        "changed_on_delta_humanized",
        "chart_id",
        "chart.id",
        "chart.slice_name",
        "created_by.first_name",
        "created_by.last_name",
        "created_on",
        "creation_method",
        "crontab",
        "crontab_humanized",
        "dashboard_id",
        "dashboard.id",
        "dashboard.dashboard_title",
        "description",
        "extra",
        "id",
        "last_eval_dttm",
        "last_state",
        "name",
        "owners.first_name",
        "owners.id",
        "owners.last_name",
        "owners.email",
        "recipients.id",
        "recipients.recipient_config_json",
        "recipients.type",
        "timezone",
        "type",
    ]
    # Slice.datasource_* are needed to load the chart relation on the list
    list_select_columns = list_columns + [
        "chart.datasource_id",
        "chart.datasource_type",
        "chart.datasource_name",
    ]
    add_columns = [
        "active",
        "chart",
        "context_markdown",
        "creation_method",
        "crontab",
        "custom_width",
        "dashboard",
        "database",
        "description",
        "extra",
        "force_screenshot",
        "grace_period",
        "log_retention",
        "name",
        "owners",
        "recipients",
        "report_format",
        "sql",
        "timezone",
        "type",
        "validator_config_json",
        "validator_type",
        "working_timeout",
    ]
    edit_columns = add_columns
    add_model_schema = ReportSchedulePostSchema()
    edit_model_schema = ReportSchedulePutSchema()

    order_columns = [
        "active",
        "description",
        "created_by.first_name",
        "changed_by.first_name",
        "changed_on",
        "changed_on_delta_humanized",
        "created_on",
        "crontab",
        "last_eval_dttm",
        "name",
        "type",
        "crontab_humanized",
    ]
    search_columns = [
        "name",
        "active",
        "changed_by",
        "created_by",
        "owners",
        "type",
        "last_state",
        "creation_method",
        "dashboard_id",
        "chart_id",
    ]
    search_filters = {"name": [ReportScheduleAllTextFilter]}
    allowed_rel_fields = {
        "owners",
        "chart",
        "dashboard",
        "database",
        "created_by",
        "changed_by",
    }

    base_related_field_filters = {
        "chart": [["id", ChartFilter, lambda: []]],
        "dashboard": [["id", DashboardAccessFilter, lambda: []]],
        "database": [["id", DatabaseFilter, lambda: []]],
        "owners": [["id", BaseFilterRelatedUsers, lambda: []]],
        "created_by": [["id", BaseFilterRelatedUsers, lambda: []]],
        "changed_by": [["id", BaseFilterRelatedUsers, lambda: []]],
    }
    text_field_rel_fields = {
        "dashboard": "dashboard_title",
        "chart": "slice_name",
        "database": "database_name",
    }
    related_field_filters = {
        "dashboard": "dashboard_title",
        "chart": "slice_name",
        "database": "database_name",
        "created_by": RelatedFieldFilter("first_name", FilterRelatedOwners),
        "changed_by": RelatedFieldFilter("first_name", FilterRelatedOwners),
        "owners": RelatedFieldFilter("first_name", FilterRelatedOwners),
    }

    apispec_parameter_schemas = {
        "get_delete_ids_schema": get_delete_ids_schema,
    }
    openapi_spec_tag = "Report Schedules"
    openapi_spec_methods = openapi_spec_methods_override

    @expose("/<int:pk>", methods=("DELETE",))
    @protect()
    @safe
    @permission_name("delete")
    @statsd_metrics
    @event_logger.log_this_with_context(
        action=lambda self, *args, **kwargs: f"{self.__class__.__name__}.delete",
        log_to_statsd=False,
    )
    def delete(self, pk: int) -> Response:
        """Delete a report schedule.
        ---
        delete:
          summary: Delete a report schedule
          parameters:
          - in: path
            schema:
              type: integer
            name: pk
            description: The report schedule pk
          responses:
            200:
              description: Item deleted
              content:
                application/json:
                  schema:
                    type: object
                    properties:
                      message:
                        type: string
            403:
              $ref: '#/components/responses/403'
            404:
              $ref: '#/components/responses/404'
            422:
              $ref: '#/components/responses/422'
            500:
              $ref: '#/components/responses/500'
        """
        try:
            DeleteReportScheduleCommand([pk]).run()
            return self.response(200, message="OK")
        except ReportScheduleNotFoundError:
            return self.response_404()
        except ReportScheduleForbiddenError:
            return self.response_403()
        except ReportScheduleDeleteFailedError as ex:
            logger.error(
                "Error deleting report schedule %s: %s",
                self.__class__.__name__,
                str(ex),
                exc_info=True,
            )
            return self.response_422(message=str(ex))

    @expose("/", methods=("POST",))
    @protect()
    @statsd_metrics
    @permission_name("post")
    @requires_json
    def post(
        self,
    ) -> Response:
        """Create a new report schedule.
        ---
        post:
          summary: Create a new report schedule
          requestBody:
            description: Report Schedule schema
            required: true
            content:
              application/json:
                schema:
                  $ref: '#/components/schemas/{{self.__class__.__name__}}.post'
          responses:
            201:
              description: Report schedule added
              content:
                application/json:
                  schema:
                    type: object
                    properties:
                      id:
                        type: number
                      result:
                        $ref: '#/components/schemas/{{self.__class__.__name__}}.post'
            400:
              $ref: '#/components/responses/400'
            401:
              $ref: '#/components/responses/401'
            404:
              $ref: '#/components/responses/404'
            422:
              $ref: '#/components/responses/422'
            500:
              $ref: '#/components/responses/500'
        """
        try:
            item = self.add_model_schema.load(request.json)
            # normally this would be covered by a decorator, however
            # due to this model being formatted incorrectly the data
            # needed some manipulation.
            event_logger.log_with_context(
                action="ReportScheduleRestApi.post",
                dashboard_id=request.json.get("dashboard", None),
                chart_id=request.json.get("chart", None),
                report_format=request.json.get("report_format", None),
                active=request.json.get("active", None),
            )
        # This validates custom Schema with custom validations
        except ValidationError as error:
            return self.response_400(message=error.messages)
        try:
            new_model = CreateReportScheduleCommand(item).run()
            return self.response(201, id=new_model.id, result=item)
        except ReportScheduleNotFoundError as ex:
            return self.response_400(message=str(ex))
        except ReportScheduleInvalidError as ex:
            return self.response_422(message=ex.normalized_messages())
        except ReportScheduleCreateFailedError as ex:
            logger.error(
                "Error creating report schedule %s: %s",
                self.__class__.__name__,
                str(ex),
                exc_info=True,
            )
            return self.response_422(message=str(ex))

    @expose("/<int:pk>", methods=("PUT",))
    @protect()
    @safe
    @statsd_metrics
    @permission_name("put")
    @requires_json
    def put(self, pk: int) -> Response:
        """Update a report schedule.
        ---
        put:
          summary: Update a report schedule
          parameters:
          - in: path
            schema:
              type: integer
            name: pk
            description: The Report Schedule pk
          requestBody:
            description: Report Schedule schema
            required: true
            content:
              application/json:
                schema:
                  $ref: '#/components/schemas/{{self.__class__.__name__}}.put'
          responses:
            200:
              description: Report Schedule changed
              content:
                application/json:
                  schema:
                    type: object
                    properties:
                      id:
                        type: number
                      result:
                        $ref: '#/components/schemas/{{self.__class__.__name__}}.put'
            400:
              $ref: '#/components/responses/400'
            401:
              $ref: '#/components/responses/401'
            403:
              $ref: '#/components/responses/403'
            404:
              $ref: '#/components/responses/404'
            422:
              $ref: '#/components/responses/422'
            500:
              $ref: '#/components/responses/500'
        """
        try:
            item = self.edit_model_schema.load(request.json)
            # normally this would be covered by a decorator, however
            # due to this model being formatted incorrectly the data
            # needed some manipulation.
            event_logger.log_with_context(
                action="ReportScheduleRestApi.put",
                dashboard_id=request.json.get("dashboard", None),
                chart_id=request.json.get("chart", None),
                report_format=request.json.get("report_format", None),
                active=request.json.get("active", None),
            )
        # This validates custom Schema with custom validations
        except ValidationError as error:
            return self.response_400(message=error.messages)
        try:
            new_model = UpdateReportScheduleCommand(pk, item).run()
            return self.response(200, id=new_model.id, result=item)
        except ReportScheduleNotFoundError:
            return self.response_404()
        except ReportScheduleInvalidError as ex:
            return self.response_422(message=ex.normalized_messages())
        except ReportScheduleForbiddenError:
            return self.response_403()
        except ReportScheduleUpdateFailedError as ex:
            logger.error(
                "Error updating report %s: %s",
                self.__class__.__name__,
                str(ex),
                exc_info=True,
            )
            return self.response_422(message=str(ex))

    @expose("/", methods=("DELETE",))
    @protect()
    @safe
    @statsd_metrics
    @rison(get_delete_ids_schema)
    @event_logger.log_this_with_context(
        action=lambda self, *args, **kwargs: f"{self.__class__.__name__}.bulk_delete",
        log_to_statsd=False,
    )
    def bulk_delete(self, **kwargs: Any) -> Response:
        """Bulk delete report schedules.
        ---
        delete:
          summary: Bulk delete report schedules
          parameters:
          - in: query
            name: q
            content:
              application/json:
                schema:
                  $ref: '#/components/schemas/get_delete_ids_schema'
          responses:
            200:
              description: Report Schedule bulk delete
              content:
                application/json:
                  schema:
                    type: object
                    properties:
                      message:
                        type: string
            401:
              $ref: '#/components/responses/401'
            403:
              $ref: '#/components/responses/403'
            404:
              $ref: '#/components/responses/404'
            422:
              $ref: '#/components/responses/422'
            500:
              $ref: '#/components/responses/500'
        """
        item_ids = kwargs["rison"]
        try:
            DeleteReportScheduleCommand(item_ids).run()
            return self.response(
                200,
                message=ngettext(
                    "Deleted %(num)d report schedule",
                    "Deleted %(num)d report schedules",
                    num=len(item_ids),
                ),
            )
        except ReportScheduleNotFoundError:
            return self.response_404()
        except ReportScheduleForbiddenError:
            return self.response_403()
        except ReportScheduleDeleteFailedError as ex:
            return self.response_422(message=str(ex))

    @expose("/execute/", methods=("POST",))
    @protect()
    @safe
    @statsd_metrics
    @requires_json
    @event_logger.log_this_with_context(
        action=lambda self, *args, **kwargs: f"{self.__class__.__name__}.execute",
        log_to_statsd=False,
    )
    def execute(self) -> Response:  # noqa: C901
        """Queue one or more report schedules for immediate execution.

        Without as_of_date the report runs exactly as its schedule would (same
        saved configuration, same state machine, same recipients), just now.
        With as_of_date it runs as a "Send now for a date" (legacy behaviour).
        ---
        post:
          summary: Execute report schedules now
          requestBody:
            required: true
            content:
              application/json:
                schema:
                  type: object
                  required:
                    - items
                  properties:
                    as_of_date:
                      type: string
                      format: date
                      description: Optional, run the report for this day
                    items:
                      type: array
                      items:
                        type: object
          responses:
            200:
              description: Reports queued
              content:
                application/json:
                  schema:
                    type: object
            400:
              $ref: '#/components/responses/400'
            401:
              $ref: '#/components/responses/401'
            403:
              $ref: '#/components/responses/403'
            500:
              $ref: '#/components/responses/500'
        """
        from datetime import datetime
        from uuid import uuid4

        from flask import current_app

        from superset.tasks.scheduler import execute as execute_task

        payload = request.json or {}
        items = payload.get("items") or []
        as_of_date = payload.get("as_of_date")
        if not items:
            return self.response_400(message="items is required")
        if not isinstance(items, list):
            return self.response_400(message="items must be a list")
        # as_of_date is optional: without it the report simply runs now, as
        # scheduled, and nothing of the report is rewritten.
        if isinstance(as_of_date, str):
            as_of_date = as_of_date.strip() or None
        if as_of_date is not None:
            if not isinstance(as_of_date, str):
                return self.response_400(message="as_of_date must be a string")
            try:
                if (
                    datetime.strptime(as_of_date, "%Y-%m-%d").strftime("%Y-%m-%d")
                    != as_of_date
                ):
                    raise ValueError
            except ValueError:
                return self.response_400(
                    message="as_of_date must be a valid date in YYYY-MM-DD format"
                )

        # No cap by default: a large selection is split into waves of
        # batch_size reports, stagger_seconds apart, so the workers (and the
        # database / browser behind them) are not hit all at once.
        # ALERT_REPORTS_SEND_NOW_MAX_BATCH > 0 still caps one request.
        max_batch = int(
            current_app.config.get("ALERT_REPORTS_SEND_NOW_MAX_BATCH", 0) or 0
        )
        batch_size = max(
            1, int(current_app.config.get("ALERT_REPORTS_SEND_NOW_BATCH_SIZE", 4))
        )
        stagger_seconds = int(
            current_app.config.get("ALERT_REPORTS_SEND_NOW_STAGGER_SECONDS", 15)
        )
        if max_batch and len(items) > max_batch:
            return self.response_400(
                message=(
                    f"Too many reports selected. "
                    f"Maximum is {max_batch} per Send now request."
                )
            )

        queued: list[dict[str, Any]] = []
        skipped: list[dict[str, Any]] = []
        errors: list[dict[str, Any]] = []

        seen_ids: set[Any] = set()
        for index, item in enumerate(items):
            report_id = item.get("id") if isinstance(item, dict) else item
            filter_date = item.get("filter_date") if isinstance(item, dict) else None
            try:
                report_id = int(report_id)  # type: ignore[arg-type]
            except (TypeError, ValueError):
                errors.append({"id": report_id, "reason": "Invalid report id"})
                continue
            # the same report twice in one request would send it twice
            if report_id in seen_ids:
                skipped.append({"id": report_id, "reason": "Duplicate"})
                continue
            seen_ids.add(report_id)

            # same owner/role filter as every other endpoint of this API: a user
            # may only fire reports they can see
            report = self.datamodel.get(report_id, self._base_filters)
            if not report:
                errors.append({"id": report_id, "reason": "Not found"})
                continue
            # a Send now of an SMS alert is sent even when the alert is switched off
            if not report.active and report.type != ReportScheduleType.SMS_ALERT:
                skipped.append({"id": report_id, "reason": "Inactive"})
                continue
            if report.last_state == ReportState.WORKING:
                skipped.append({"id": report_id, "reason": "Already working"})
                continue
            # a Send now already queued but not started yet is not WORKING; a
            # second one would run on top of it and patch the same charts
            if _send_now_pending(report):
                skipped.append({"id": report_id, "reason": "Send now already queued"})
                continue

            if as_of_date:
                filter_date_error = _validate_filter_date_column(report, filter_date)
                if filter_date_error:
                    errors.append({"id": report_id, "reason": filter_date_error})
                    continue

            try:
                send_now_task_id = str(uuid4())
                if as_of_date:
                    # Persist send-now context for the worker. The task id ties
                    # it to this one execution; scheduled runs (other task ids)
                    # ignore it.
                    extra = dict(report.extra or {})
                    extra["send_now"] = {
                        "task_id": send_now_task_id,
                        "previous_force_screenshot": bool(report.force_screenshot),
                        "as_of_date": as_of_date,
                        "filter_date": (
                            filter_date.strip()
                            if isinstance(filter_date, str)
                            else filter_date
                        ),
                        "requested_at": datetime.utcnow().isoformat(),
                    }
                    report.extra = extra
                    report.force_screenshot = True
                    db.session.commit()

                if report.type == ReportScheduleType.SMS_ALERT and not as_of_date:
                    # mark the execution as a Send now (the grace period does not
                    # apply to it), the worker drops the mark when it is done
                    extra = dict(report.extra or {})
                    extra["send_now"] = {
                        "task_id": send_now_task_id,
                        "previous_force_screenshot": bool(report.force_screenshot),
                        "requested_at": datetime.utcnow().isoformat(),
                    }
                    report.extra = extra
                    db.session.commit()

                # Wave number: reports of the same wave start together, the
                # next wave starts stagger_seconds later. Relative countdown is
                # safer than an absolute eta when worker clocks drift.
                countdown = (index // batch_size) * stagger_seconds
                # worker clocks drift). scheduled_dttm fallback lives in
                # tasks/scheduler.py because request.eta is None after countdown.
                async_options: dict[str, Any] = {
                    "countdown": countdown,
                }
                if report.working_timeout is not None and current_app.config.get(
                    "ALERT_REPORTS_WORKING_TIME_OUT_KILL"
                ):
                    async_options["time_limit"] = (
                        report.working_timeout
                        + current_app.config["ALERT_REPORTS_WORKING_TIME_OUT_LAG"]
                    )
                    async_options["soft_time_limit"] = (
                        report.working_timeout
                        + current_app.config["ALERT_REPORTS_WORKING_SOFT_TIME_OUT_LAG"]
                    )
                # Only pass report_id. as_of_date/filter_date are already persisted
                # on report.extra["send_now"] and read by the worker (avoids signature
                # mismatch when an older reports.execute task is still registered).
                task = execute_task.apply_async(
                    (report_id,), task_id=send_now_task_id, **async_options
                )
                queued.append(
                    {
                        "id": report_id,
                        "task_id": task.id or str(uuid4()),
                        "name": report.name,
                        "countdown": countdown,
                    }
                )
            except Exception as ex:  # pylint: disable=broad-except
                db.session.rollback()
                logger.exception("Failed to queue report %s", report_id)
                errors.append({"id": report_id, "reason": str(ex)})

        return self.response(
            200,
            result={
                "queued": queued,
                "skipped": skipped,
                "errors": errors,
                "as_of_date": as_of_date,
                "stagger_seconds": stagger_seconds,
                "batch_size": batch_size,
                "max_batch": max_batch,
            },
        )

    @expose("/slack_channels/", methods=("GET",))
    @protect()
    @rison(get_slack_channels_schema)
    @safe
    @statsd_metrics
    @event_logger.log_this_with_context(
        action=lambda self,
        *args,
        **kwargs: f"{self.__class__.__name__}.slack_channels",
        log_to_statsd=False,
    )
    def slack_channels(self, **kwargs: Any) -> Response:
        """Get slack channels.
        ---
        get:
          summary: Get slack channels
          description: Get slack channels
          parameters:
            - in: query
              name: q
              content:
                application/json:
                  schema:
                    $ref: '#/components/schemas/get_slack_channels_schema'
          responses:
            200:
              description: Slack channels
              content:
                application/json:
                  schema:
                    type: object
                    properties:
                      result:
                        type: array
                        items:
                          type: object
                          properties:
                            id:
                              type: string
                            name:
                              type: string
            401:
              $ref: '#/components/responses/401'
            403:
              $ref: '#/components/responses/403'
            404:
              $ref: '#/components/responses/404'
            422:
              $ref: '#/components/responses/422'
            500:
              $ref: '#/components/responses/500'
        """
        try:
            params = kwargs.get("rison", {})
            search_string = params.get("search_string")
            types = params.get("types", [])
            exact_match = params.get("exact_match", False)
            force = params.get("force", False)
            channels = get_channels_with_search(
                search_string=search_string,
                types=types,
                exact_match=exact_match,
                force=force,
            )
            return self.response(200, result=channels)
        except SupersetException as ex:
            logger.error("Error fetching slack channels %s", str(ex))
            return self.response_422(message=str(ex))
