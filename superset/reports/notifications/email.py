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
import io
import logging
import re
import textwrap
import zipfile
from dataclasses import dataclass
from datetime import datetime
from email.utils import parseaddr
from typing import Any, Optional

import nh3
import pandas as pd
from flask import current_app
from flask_babel import gettext as __
from pytz import timezone

from superset import is_feature_enabled
from superset.exceptions import SupersetErrorsException
from superset.reports.models import ReportRecipientType
from superset.reports.notifications.base import BaseNotification
from superset.reports.notifications.exceptions import NotificationError
from superset.utils import json
from superset.utils.core import HeaderDataType, send_email_smtp
from superset.utils.decorators import statsd_gauge
from superset.utils.filename_utils import sanitize_filename
from superset.utils.link_redirect import process_html_links

logger = logging.getLogger(__name__)

# Unitel: columns searched (in order) for the business date of a CSV report
REPORT_DATE_COLUMNS = ("BUSINESS_DATE", "DATE", "date", "business_date")


def _zip_bytes(filename: str, content: bytes) -> bytes:
    """Compress a bytes object into a zip archive containing the file."""
    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as zip_file:
        zip_file.writestr(filename, content)
    return zip_buffer.getvalue()


def _first_date_in(df: pd.DataFrame) -> Optional[str]:
    """DD-MM-YYYY of the first parseable value in a date-like column."""
    candidates = [c for c in REPORT_DATE_COLUMNS if c in df.columns] + [
        c for c in df.columns if "date" in str(c).lower()
    ]
    for col in candidates:
        idx = df[col].dropna().first_valid_index()
        if idx is None:
            continue
        parsed = pd.to_datetime(df.loc[idx, col], errors="coerce")
        if pd.notnull(parsed):
            return parsed.strftime("%d-%m-%Y")
    return None


TABLE_TAGS = {"table", "th", "tr", "td", "thead", "tbody", "tfoot"}
TABLE_ATTRIBUTES = {"colspan", "rowspan", "halign", "border", "class"}

ALLOWED_TAGS = {
    "a",
    "abbr",
    "acronym",
    "b",
    "blockquote",
    "br",
    "code",
    "div",
    "em",
    "i",
    "li",
    "ol",
    "p",
    "strong",
    "ul",
}.union(TABLE_TAGS)

ALLOWED_TABLE_ATTRIBUTES = {tag: TABLE_ATTRIBUTES for tag in TABLE_TAGS}
ALLOWED_ATTRIBUTES = {
    "a": {"href", "title"},
    "abbr": {"title"},
    "acronym": {"title"},
    **ALLOWED_TABLE_ATTRIBUTES,
}


@dataclass
class EmailContent:
    body: str
    header_data: Optional[HeaderDataType] = None
    data: Optional[dict[str, Any]] = None
    pdf: Optional[dict[str, bytes]] = None
    images: Optional[dict[str, bytes]] = None


class EmailNotification(BaseNotification):  # pylint: disable=too-few-public-methods
    """
    Sends an email notification for a report recipient
    """

    type = ReportRecipientType.EMAIL
    now = datetime.now(timezone("UTC"))

    @property
    def _name(self) -> str:
        """Include date format in the name if feature flag is enabled"""
        return (
            self._parse_name(self._content.name)
            if is_feature_enabled("DATE_FORMAT_IN_EMAIL_SUBJECT")
            else self._content.name
        )

    @staticmethod
    def _get_smtp_domain() -> str:
        return parseaddr(current_app.config["SMTP_MAIL_FROM"])[1].split("@")[1]

    def _error_template(self, text: str) -> str:
        # Unitel: no "Explore in Superset" link, the internal URL is not reachable
        # from the mail clients that receive the reports
        return __(
            """
            <p>Your report/alert was unable to be generated because of the following error: %(text)s</p>
            <p>Please check your dashboard/chart for errors.</p>
            """,  # noqa: E501
            text=text,
        )

    def _report_date(self, tz: Any) -> str:
        """Business date of the report data, else today in the report timezone."""
        try:
            if self._content.embedded_data is not None:
                if found := _first_date_in(self._content.embedded_data):
                    return found
            if self._content.csv:
                df = pd.read_csv(io.BytesIO(self._content.csv), nrows=5)
                if found := _first_date_in(df):
                    return found
            if self._content.xml:
                df = pd.read_xml(io.BytesIO(self._content.xml), parser="etree", dtype=str)
                if found := _first_date_in(df.head(5)):
                    return found
        except Exception as ex:  # pylint: disable=broad-except
            logger.warning("Failed to extract date from report data: %s", ex)
        return datetime.now(tz).strftime("%d-%m-%Y")

    def _get_csv_filename(self) -> str:
        """Report_{chart}_{DD-MM-YYYY}.csv, or {email subject}_{date}.csv.

        The AUTO_MAIL_ prefix of a chart name is dropped. Non-CSV reports keep
        the upstream name.
        """
        # pylint: disable=import-outside-toplevel
        from superset.reports.models import ReportDataFormat

        report_schedule = self._content.report_schedule
        if not report_schedule or report_schedule.report_format != ReportDataFormat.CSV:
            return __("%(name)s.csv", name=self._name)

        date_str = self._report_date(timezone(report_schedule.timezone or "UTC"))
        if report_schedule.email_subject:
            base_name = report_schedule.email_subject
        elif report_schedule.chart:
            chart_name = report_schedule.chart.slice_name
            base_name = f"Report_{chart_name.removeprefix('AUTO_MAIL_')}"
        else:
            base_name = f"Report_{report_schedule.name}"
        return f"{sanitize_filename(base_name)}_{date_str}.csv"

    def _get_xml_filename(self) -> str:
        """Same naming as the CSV report, with the .xml extension."""
        report_schedule = self._content.report_schedule
        if not report_schedule:
            return __("%(name)s.xml", name=self._name)

        date_str = self._report_date(timezone(report_schedule.timezone or "UTC"))
        if report_schedule.email_subject:
            base_name = report_schedule.email_subject
        elif report_schedule.chart:
            chart_name = report_schedule.chart.slice_name
            base_name = f"Report_{chart_name.removeprefix('AUTO_MAIL_')}"
        else:
            base_name = f"Report_{report_schedule.name}"
        return f"{sanitize_filename(base_name)}_{date_str}.xml"

    def _get_content(self) -> EmailContent:
        if self._content.text:
            return EmailContent(body=self._error_template(self._content.text))
        # Get the domain from the 'From' address ..
        # and make a message id without the < > in the end

        images = {}
        data_attachments: dict[str, Any] = {}

        if self._content.screenshots:
            for idx, screenshot in enumerate(self._content.screenshots):
                image_name = __("%(name)s_%(idx)s.png", name=self._name, idx=idx + 1)
                # the name doubles as the inline Content-ID: spaces and accented
                # characters in report names break the cid: reference
                images[re.sub(r"[^a-zA-Z0-9_.-]", "_", image_name)] = screenshot

        # Strip any malicious HTML from the description
        # pylint: disable=no-member
        description = nh3.clean(
            (self._content.description or "").replace("\n", "<br>"),
            tags=ALLOWED_TAGS,
            attributes=ALLOWED_ATTRIBUTES,
        )

        # Rewrite external links to go through the redirect warning page
        description = process_html_links(description)

        # Strip malicious HTML from embedded data, allowing only table elements
        if self._content.embedded_data is not None:
            df = self._content.embedded_data
            # pylint: disable=no-member
            html_table = nh3.clean(
                df.to_html(na_rep="", index=True, escape=True),
                # pandas will escape the HTML in cells already, so passing
                # more allowed tags here will not work
                tags=TABLE_TAGS,
                attributes=ALLOWED_TABLE_ATTRIBUTES,
            )
            html_table = process_html_links(html_table)
        else:
            html_table = ""

        img_tags = []
        for img_name in images.keys():
            img_tags.append(f'<div class="image"><img src="cid:{img_name}"></div>')
        img_tag = "\n".join(img_tags)
        body = textwrap.dedent(
            f"""
            <html>
              <head>
                <style type="text/css">
                  table, th, td {{
                    border-collapse: collapse;
                    border-color: rgb(200, 212, 227);
                    color: rgb(42, 63, 95);
                    padding: 4px 8px;
                  }}
                  .image{{
                      margin-bottom: 18px;
                      min-width: 1000px;
                  }}
                </style>
              </head>
              <body>
                <div>{description}</div>
                <br>
                {html_table}
                {img_tag}
              </body>
            </html>
            """
        )
        if self._content.csv:
            csv_filename = self._get_csv_filename()
            report_schedule = self._content.report_schedule
            if report_schedule and (report_schedule.extra or {}).get(
                "send_as_zip", True
            ):
                data_attachments[csv_filename.replace(".csv", ".zip")] = _zip_bytes(
                    csv_filename, self._content.csv
                )
            else:
                data_attachments[csv_filename] = self._content.csv

        if self._content.xml:
            xml_filename = self._get_xml_filename()
            report_schedule = self._content.report_schedule
            if report_schedule and (report_schedule.extra or {}).get(
                "send_as_zip", True
            ):
                data_attachments[xml_filename.replace(".xml", ".zip")] = _zip_bytes(
                    xml_filename, self._content.xml
                )
            else:
                data_attachments[xml_filename] = self._content.xml

        pdf_data = None
        if self._content.pdf:
            pdf_data = {__("%(name)s.pdf", name=self._name): self._content.pdf}

        return EmailContent(
            body=body,
            images=images,
            pdf=pdf_data,
            data=data_attachments or None,
            header_data=self._content.header_data,
        )

    def _get_subject(self) -> str:
        prefix = (current_app.config["EMAIL_REPORTS_SUBJECT_PREFIX"] or "").strip()
        if not prefix:
            return self._name
        return __(
            "%(prefix)s %(title)s",
            prefix=prefix,
            title=self._name,
        )

    def _parse_name(self, name: str) -> str:
        """If user add a date format to the subject, parse it to the real date
        This feature is hidden behind a feature flag `DATE_FORMAT_IN_EMAIL_SUBJECT`
        by default it is disabled
        """
        return self.now.strftime(name)

    def _get_call_to_action(self) -> str:
        return __(current_app.config["EMAIL_REPORTS_CTA"])

    def _get_to(self) -> str:
        return json.loads(self._recipient.recipient_config_json)["target"]

    def _get_cc(self) -> str:
        # To accommodate backward compatibility
        return json.loads(self._recipient.recipient_config_json).get("ccTarget", "")

    def _get_bcc(self) -> str:
        # To accommodate backward compatibility
        return json.loads(self._recipient.recipient_config_json).get("bccTarget", "")

    @statsd_gauge("reports.email.send")
    def send(self) -> None:
        subject = self._get_subject()
        content = self._get_content()
        to = self._get_to()
        cc = self._get_cc()
        bcc = self._get_bcc()

        try:
            send_email_smtp(
                to,
                subject,
                content.body,
                current_app.config,
                files=[],
                data=content.data,
                pdf=content.pdf,
                images=content.images,
                mime_subtype="related",
                dryrun=False,
                cc=cc,
                bcc=bcc,
                header_data=content.header_data,
            )
            logger.info(
                "Report sent to email, task_id: %s, notification content is %s",
                content.header_data.get("execution_id")
                if content.header_data
                else None,
                content.header_data,
            )
        except SupersetErrorsException as ex:
            raise NotificationError(
                ";".join([error.message for error in ex.errors])
            ) from ex
        except Exception as ex:
            raise NotificationError(str(ex)) from ex
