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
"""Checks for Unitel customizations ported from 4.1.2."""

from typing import Any

import pytest

from superset.commands.security.exceptions import RLSClauseValidationError
from superset.commands.security.rls_clause import _referenced_columns
from superset.daos.dashboard import DashboardDAO


def test_remint_native_filter_ids_keeps_cascade_links() -> None:
    filters: list[dict[str, Any]] = [
        {"id": "NATIVE_FILTER-a", "cascadeParentIds": []},
        {"id": "NATIVE_FILTER-b", "cascadeParentIds": ["NATIVE_FILTER-a"]},
        {"id": "NATIVE_FILTER_DIVIDER-c"},
    ]
    metadata: dict[str, Any] = {"native_filter_configuration": filters}
    DashboardDAO.remint_native_filter_ids(metadata)
    a, b, c = filters
    assert a["id"].startswith("NATIVE_FILTER-")
    assert a["id"] != "NATIVE_FILTER-a"
    assert b["cascadeParentIds"] == [a["id"]]
    assert c["id"].startswith("NATIVE_FILTER_DIVIDER-")


def test_remint_native_filter_ids_ignores_missing_config() -> None:
    metadata: dict[str, Any] = {}
    DashboardDAO.remint_native_filter_ids(metadata)
    assert metadata == {}


def test_rls_referenced_columns_skips_pseudo_columns_and_subqueries() -> None:
    clause = (
        "region = 'VT' AND created_at < SYSDATE "
        "AND partner_id IN (SELECT id FROM partners WHERE active = 1)"
    )
    assert _referenced_columns(clause, "oracle") == {
        "region",
        "created_at",
        "partner_id",
    }


def test_rls_unparseable_clause_is_rejected() -> None:
    with pytest.raises(RLSClauseValidationError):
        _referenced_columns("region = ", None)


def test_untyped_oracle_column_compares_as_timestamp() -> None:
    from datetime import datetime

    from superset.connectors.sqla.models import SqlaTable, TableColumn
    from superset.models.core import Database

    dttm = datetime(2023, 1, 1, 1, 23, 45)
    oracle = SqlaTable(database=Database(sqlalchemy_uri="oracle://"))
    assert oracle.dttm_sql_literal(dttm, TableColumn()).startswith("TO_TIMESTAMP(")
    # an explicit python_date_format still wins
    formatted = TableColumn(python_date_format="%Y-%m-%d")
    assert oracle.dttm_sql_literal(dttm, formatted) == "'2023-01-01'"


@pytest.mark.parametrize(
    "roles,alpha,view_all",
    [
        (["Admin"], False, True),
        (["Alpha"], True, True),
        (["grp_alpha", "sql_lab"], True, True),
        (["Gamma"], False, True),
        (["GRP_GAMMA"], False, True),
        (["SFTITSTAFF", "sql_lab"], False, False),
        # substring matches used to grant view-all in the 4.1.2 filter
        (["not_gamma"], False, False),
        ([], False, False),
    ],
)
def test_unitel_role_model(
    mocker: Any, roles: list[str], alpha: bool, view_all: bool
) -> None:
    from superset import security_manager

    role_objs = [mocker.MagicMock(name=r) for r in roles]
    for obj, name in zip(role_objs, roles, strict=True):
        obj.name = name
    mocker.patch.object(security_manager, "get_user_roles", return_value=role_objs)
    mocker.patch.object(security_manager, "is_guest_user", return_value=False)
    mocker.patch("superset.security.manager.g", user=mocker.MagicMock())
    mocker.patch(
        "superset.security.manager.get_conf",
        return_value={"AUTH_ROLE_ADMIN": "Admin"},
    )
    assert security_manager.is_alpha() is alpha
    assert security_manager.can_view_all_dashboards() is view_all


def test_guest_user_is_never_alpha(mocker: Any) -> None:
    from superset import security_manager

    gamma = mocker.MagicMock()
    gamma.name = "Gamma"
    mocker.patch.object(security_manager, "get_user_roles", return_value=[gamma])
    mocker.patch.object(security_manager, "is_guest_user", return_value=True)
    mocker.patch("superset.security.manager.g", user=mocker.MagicMock())
    mocker.patch(
        "superset.security.manager.get_conf",
        return_value={"AUTH_ROLE_ADMIN": "Admin"},
    )
    assert security_manager.can_view_all_dashboards() is False


def test_custom_auth_uses_partner_role_codes(mocker: Any) -> None:
    from superset_custom_auth import ExternalAPIAuthManager

    sm = object.__new__(ExternalAPIAuthManager)  # skip appbuilder wiring
    mocker.patch("superset.security.manager.g", user=mocker.MagicMock())
    mocker.patch(
        "superset.security.manager.get_conf",
        return_value={"AUTH_ROLE_ADMIN": "Admin"},
    )
    mocker.patch.object(ExternalAPIAuthManager, "get_user_roles", return_value=[])
    mocker.patch.object(
        ExternalAPIAuthManager, "_role_names_lower", return_value={"grp_alpha"}
    )
    mocker.patch.object(ExternalAPIAuthManager, "is_guest_user", return_value=False)
    mocker.patch("superset_custom_auth.g", user=mocker.MagicMock())
    assert sm.is_alpha() is True
    assert sm.can_view_all_dashboards() is True

    mocker.patch.object(ExternalAPIAuthManager, "is_guest_user", return_value=True)
    assert sm.is_alpha() is False


def test_partner_roles_in_session_only_apply_to_their_user(
    app: Any, mocker: Any
) -> None:
    from flask import session

    from superset_custom_auth import ExternalAPIAuthManager

    sm = object.__new__(ExternalAPIAuthManager)
    ctx = app.test_request_context()
    ctx.push()
    session["external_api_user"] = {"username": "alice", "roles": ["Admin"]}
    alice = mocker.MagicMock(username="alice")
    bob = mocker.MagicMock(username="bob")

    mocker.patch("superset_custom_auth.g", user=alice)
    assert sm._session_external_user()["roles"] == ["Admin"]

    mocker.patch("superset_custom_auth.g", user=bob)
    assert sm._session_external_user() == {}
    ctx.pop()


def _png_data_uri() -> str:
    import base64
    import struct
    import zlib

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data))
        )

    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(b"\x00\xff\x00\x00"))
        + chunk(b"IEND", b"")
    )
    return "data:image/png;base64," + base64.b64encode(png).decode()


def test_word_template_fills_text_and_chart_placeholders(tmp_path: Any) -> None:
    import io

    from docx import Document

    from superset.dashboards.word_export import build_template_word_document

    template = Document()
    template.add_paragraph("BÁO CÁO NGÀY {{ report_date }}")
    template.add_paragraph("{{ 1. Tỷ lệ giao dịch thành công }}")
    template.add_paragraph("{{ unknown_placeholder }}")
    path = tmp_path / "tmpl.docx"
    template.save(path)

    output = build_template_word_document(
        [{"name": "1.  tỷ lệ giao dịch thành công", "image": _png_data_uri()}],
        path,
        {"report_date": "29/11/2026"},
    )
    doc = Document(io.BytesIO(output))
    texts = [p.text for p in doc.paragraphs]
    assert texts[0] == "BÁO CÁO NGÀY 29/11/2026"
    # chart matched despite case/whitespace differences, replaced by an image
    assert len(doc.inline_shapes) == 1
    assert texts[2] == "{{ unknown_placeholder }}"


def test_docx_content_disposition_keeps_unicode_name() -> None:
    from superset.views.base import attachment_content_disposition

    header = attachment_content_disposition('Báo cáo\r\n"ngày".docx')
    assert "\r" not in header
    assert "\n" not in header
    assert 'filename="Bao_cao_ngay_.docx"' in header
    assert "filename*=UTF-8''B%C3%A1o%20c%C3%A1o_" in header


def test_default_word_grid_ignores_huge_client_indices() -> None:
    import io

    from docx import Document

    from superset.dashboards.word_export import build_default_word_document

    charts = [
        {"image": _png_data_uri(), "row": 10**9, "col": 0},
        {"image": _png_data_uri(), "row": 3, "col": "bad"},
    ]
    doc = Document(io.BytesIO(build_default_word_document(charts, "T")))
    table = doc.tables[0]
    assert len(table.rows) == 2
    assert len(table.columns) == 1


def test_report_cache_key_is_scoped_to_dashboard_and_user() -> None:
    from superset.tasks.report_export import report_cache_key, report_cache_prefix

    key = report_cache_key(7, 42, "abc", "pdf")
    assert key.startswith(report_cache_prefix(7, 42))
    assert not key.startswith(report_cache_prefix(7, 43))
    assert not key.startswith(report_cache_prefix(70, 42))


def test_video_wall_template_escapes_chart_titles() -> None:
    from pathlib import Path

    from jinja2 import Environment, FileSystemLoader

    import superset

    templates = Path(superset.__file__).parent / "templates"
    env = Environment(loader=FileSystemLoader(templates), autoescape=True)
    html = env.get_template("superset/video_wall.html").render(
        superset_url="http://x",
        charts=[{"id": 1, "title": "</script><script>alert(1)</script>"}],
        rotation_interval=30,
        dashboard_title="T",
    )
    script = html.split("const CHARTS = ", 1)[1].split(";", 1)[0]
    assert "</script>" not in script
    assert "\\u003c/script\\u003e" in script


def test_video_wall_requires_login(client: Any) -> None:
    response = client.get("/superset/video-wall/?charts=1,2")
    assert response.status_code in (302, 401)


def test_default_excel_workbook_is_sized_by_chart_count() -> None:
    import io

    from openpyxl import load_workbook

    from superset.dashboards.excel_export import build_default_excel_workbook

    charts = [
        {"name": "A", "image": _png_data_uri(), "row": 0, "col": 10**6},
        {"name": "B", "image": _png_data_uri(), "row": 10**6, "col": "x"},
    ]
    wb = load_workbook(io.BytesIO(build_default_excel_workbook(charts, "T", {})))
    ws = wb.active
    assert ws["A1"].value == "T"
    assert ws.max_column < 50
    assert ws.max_row < 100


def test_dashboard_tabs_must_be_existing_tabs(mocker: Any) -> None:
    from typing import cast

    from marshmallow import ValidationError

    from superset.commands.report.base import BaseReportScheduleCommand
    from superset.reports.types import ReportScheduleExtra
    from superset.utils import json

    dashboard = mocker.MagicMock()
    dashboard.position_json = json.dumps(
        {"TAB-a": {"type": "TAB"}, "CHART-1": {"type": "CHART"}}
    )
    errors: list[ValidationError] = []
    BaseReportScheduleCommand._validate_dashboard_tabs(
        cast(ReportScheduleExtra, {"dashboard_tabs": ["TAB-a"]}), dashboard, errors
    )
    assert errors == []
    BaseReportScheduleCommand._validate_dashboard_tabs(
        cast(ReportScheduleExtra, {"dashboard_tabs": ["TAB-a", "CHART-1", "TAB-gone"]}),
        dashboard,
        errors,
    )
    assert len(errors) == 1
    assert "CHART-1" in str(errors[0].messages)
    assert "TAB-gone" in str(errors[0].messages)


@pytest.mark.parametrize(
    "extra,send_now,upstream",
    [
        ({"dashboard": {"anchor": "TAB-a"}}, False, True),
        ({"dashboard": {"anchor": "TAB-a"}, "dashboard_tabs": ["TAB-a"]}, False, False),
        ({"dashboard": {"anchor": "TAB-a"}}, True, False),
        ({}, False, False),
    ],
)
def test_dashboard_screenshot_urls_routing(
    mocker: Any, extra: dict[str, Any], send_now: bool, upstream: bool
) -> None:
    from superset.commands.report.execute import BaseReportState

    state = object.__new__(BaseReportState)
    state._report_schedule = mocker.MagicMock(extra=extra)
    mocker.patch.object(state, "_has_send_now_override", return_value=send_now)
    mocker.patch.object(state, "get_dashboard_urls", return_value=["upstream"])
    mocker.patch.object(
        state, "_get_dashboard_tab_paths", return_value=[["T1"], ["T2"]]
    )
    mocker.patch.object(
        state, "_get_url", side_effect=lambda active_tabs=None: f"tab:{active_tabs}"
    )
    urls = state._get_dashboard_screenshot_urls()
    if upstream:
        assert urls == ["upstream"]
    else:
        assert urls == ["tab:['T1']", "tab:['T2']"]


def test_upload_file_csv_cells_are_formula_safe() -> None:
    from superset.upload_file.export import _csv_safe

    assert _csv_safe("=HYPERLINK(1)") == "'=HYPERLINK(1)"
    assert _csv_safe("@SUM(A1)") == "'@SUM(A1)"
    assert _csv_safe("-1234.5") == "-1234.5"
    assert _csv_safe("+84901234567") == "+84901234567"
    assert _csv_safe("plain") == "plain"


def test_upload_file_rejects_oversized_unzipped_xlsx(monkeypatch) -> None:
    import io as _io

    import pandas as pd

    from superset.upload_file import validator

    buffer = _io.BytesIO()
    pd.DataFrame({"a": ["x" * 100] * 50}).to_excel(buffer, index=False)
    content = buffer.getvalue()
    assert validator.read_rows("f.xlsx", content)[0] == ["a"]

    monkeypatch.setattr(validator, "MAX_XLSX_UNZIPPED_SIZE", 1000)
    with pytest.raises(validator.UploadFileError):
        validator.read_rows("f.xlsx", content)
    with pytest.raises(validator.UploadFileError):
        validator.read_rows("f.xlsx", b"not a zip")


def test_accessible_chart_name_uses_dao_filter(mocker) -> None:
    from superset.common.query_context_processor import accessible_chart_name

    find = mocker.patch("superset.daos.chart.ChartDAO.find_by_id", return_value=None)
    assert accessible_chart_name("12") is None
    find.assert_called_once_with(12)
    assert accessible_chart_name("1 or 1=1") is None
    assert accessible_chart_name(None) is None
    find.return_value = mocker.Mock(slice_name="Tỷ lệ")
    assert accessible_chart_name(12) == "Tỷ lệ"


def test_result_set_oracle_mixed_int_decimal_is_float() -> None:
    """Oracle NUMBER: int for 100, Decimal for 98.27 -> one float column."""
    from decimal import Decimal

    from superset.db_engine_specs.oracle import OracleEngineSpec
    from superset.result_set import SupersetResultSet

    rows = [("a", 100), ("b", Decimal("98.27")), ("c", None)]
    description = [
        ("LABEL", "str", None, None, None, None, True),
        ("PCT", "number", None, None, None, None, True),
    ]
    df = SupersetResultSet(rows, description, OracleEngineSpec).to_pandas_df()
    assert str(df["PCT"].dtype) == "float64"
    assert df["PCT"].tolist()[:2] == [100.0, 98.27]
    # a real mix of numbers and text still falls back to strings
    rows = [("a", 1), ("b", "x")]
    df = SupersetResultSet(rows, description, OracleEngineSpec).to_pandas_df()
    assert df["PCT"].tolist() == ["1", "x"]


def test_dashboard_report_period_and_addresses() -> None:
    from datetime import date

    from superset.tasks.report_export import _addresses, grain_value, report_period

    day = date(2026, 11, 30)
    # a day report is the month to date, like the dashboard's time filter
    assert report_period("day", day) == (date(2026, 11, 1), day)
    assert report_period("week", day) == (date(2026, 11, 24), day)
    assert report_period("month", day) == (date(2026, 11, 1), day)
    assert grain_value("day", date(2026, 11, 1), day) == "2026-11-30"
    assert grain_value("week", date(2026, 11, 24), day) == "2026-11-24"
    assert grain_value("month", date(2026, 11, 1), day) == "2026-11"
    assert _addresses("a@x.vn; b@x.vn, ") == ["a@x.vn", "b@x.vn"]
    assert _addresses(["a@x.vn", ""]) == ["a@x.vn"]
    assert _addresses(None) == []


def test_send_scheduled_dashboard_report(mocker, app_context) -> None:
    from flask import current_app

    from superset.tasks import report_export

    schedule = {
        "name": "BC_CLSP",
        "dashboard_id": 231,
        "time_grain": "day",
        "date_offset_days": 1,
        "filename": "BC_CLSP_{date:%d%m%Y}.pdf",
        "subject": "BAO CAO NGAY {report_date}",
        "body_html": "<p>den ngay {report_date}</p>",
        "recipients": ["boss@x.vn"],
        "cc": ["cc@x.vn"],
    }
    mocker.patch.dict(current_app.config, {"DASHBOARD_REPORT_SCHEDULES": [schedule]})
    dashboard = mocker.Mock(id=231, slug=None, dashboard_title="KPI")
    mocker.patch("superset.models.dashboard.Dashboard.get", return_value=dashboard)
    mocker.patch.object(
        report_export.security_manager, "find_user", return_value=mocker.Mock()
    )
    render = mocker.patch.object(
        report_export, "render_dashboard_report", return_value=(b"%PDF", "x.pdf")
    )
    send = mocker.patch("superset.utils.core.send_email_smtp")

    # test run: only the given address, no cc, sent even if the schedule is dry run
    schedule["dry_run"] = True
    result = report_export.send_scheduled_dashboard_report(
        "BC_CLSP", to="dungvv@fetek.vn", report_date="2026-11-30"
    )
    assert result["sent"]
    assert result["to"] == ["dungvv@fetek.vn"]
    assert result["cc"] == []
    args, kwargs = send.call_args
    assert args[0] == "dungvv@fetek.vn"
    assert args[1] == "BAO CAO NGAY 30/11/2026"
    assert "30/11/2026" in args[2]
    assert kwargs["pdf"] == {"BC_CLSP_30112026.pdf": b"%PDF"}
    assert kwargs["cc"] is None
    url = render.call_args[0][1]
    assert "current_start_date=2026-11-01" in url
    assert "grain_value=2026-11-30" in url
    assert "time_grain=day" in url

    # scheduled run with dry_run: built, not sent
    send.reset_mock()
    result = report_export.send_scheduled_dashboard_report("BC_CLSP")
    assert result["sent"] is False
    assert send.call_count == 0

    # scheduled run: configured recipients and cc
    schedule["dry_run"] = False
    report_export.send_scheduled_dashboard_report("BC_CLSP")
    args, kwargs = send.call_args
    assert args[0] == "boss@x.vn"
    assert kwargs["cc"] == "cc@x.vn"


def test_single_statement_runs_as_written(mocker, app_context) -> None:
    """sqlglot must not regenerate Oracle SQL before it runs (ORA-00905 etc)."""
    from contextlib import nullcontext

    from superset.db_engine_specs.oracle import OracleEngineSpec
    from superset.models.core import Database

    database = Database(database_name="ora", sqlalchemy_uri="oracle://")
    conn = mocker.MagicMock()
    mocker.patch.object(database, "get_raw_connection", return_value=nullcontext(conn))
    mocker.patch.object(
        database, "get_sqla_engine", return_value=nullcontext(mocker.MagicMock())
    )
    executed = mocker.patch.object(OracleEngineSpec, "execute")
    mocker.patch.object(OracleEngineSpec, "fetch_data", return_value=[])

    sql = (
        "SELECT * FROM t WHERE d >= DATE '2026-01-01' "
        "AND x = TO_DATE('2026-07-01T00:00:00', 'YYYY-MM-DD\"T\"HH24:MI:SS');\n"
    )
    database._execute_sql_with_mutation_and_logging(sql, fetch_last_result=True)
    assert executed.call_args.args[1] == sql.strip(" \n;")

    executed.reset_mock()
    database._execute_sql_with_mutation_and_logging("SELECT 1; SELECT 2")
    assert executed.call_count == 2


def test_typed_oracle_string_column_keeps_plain_literal() -> None:
    from datetime import datetime

    from superset.connectors.sqla.models import SqlaTable, TableColumn
    from superset.models.core import Database

    oracle = SqlaTable(database=Database(sqlalchemy_uri="oracle://"))
    literal = oracle.dttm_sql_literal(
        datetime(2026, 11, 30), TableColumn(type="STRING")
    )
    assert literal == "'2026-11-30 00:00:00.000000'"


def test_unparseable_oracle_expression_runs_as_written(mocker, app_context) -> None:
    """sqlglot cannot parse DEFAULT ON CONVERSION ERROR; 4.1.2 ran it as is."""
    from contextlib import nullcontext

    from superset.connectors.sqla.models import SqlaTable
    from superset.db_engine_specs.oracle import OracleEngineSpec
    from superset.exceptions import SupersetParseError
    from superset.models.core import Database

    expr = "CAST(TO_NUMBER(TRIM(X) DEFAULT 0 ON CONVERSION ERROR) AS NUMBER(20,2))"
    database = Database(database_name="ora", sqlalchemy_uri="oracle://")
    table = SqlaTable(database=database, table_name="t")
    select = table._process_select_expression
    assert select(expr, 1, "oracle", "", None, allow_unparsed=True) == f"({expr})"
    # never for WHERE / HAVING (default), next to the RLS predicates
    with pytest.raises(SupersetParseError):
        select(expr, 1, "oracle", "", None)
    # nothing that could escape its place or hide the rest of the query
    for bad in (
        "(SELECT p FROM secret) DEFAULT 0 ON CONVERSION ERROR",
        "TO_NUMBER(x DEFAULT 0 ON CONVERSION ERROR)) OR (1=1",
        "TO_NUMBER(x DEFAULT 0 ON CONVERSION ERROR) --",
        "TO_NUMBER(x DEFAULT 0 ON CONVERSION ERROR) /* x */",
        "TO_NUMBER(x DEFAULT '0 ON CONVERSION ERROR)",
    ):
        with pytest.raises(SupersetParseError):
            select(bad, 1, "oracle", "", None, allow_unparsed=True)

    conn = mocker.MagicMock()
    mocker.patch.object(database, "get_raw_connection", return_value=nullcontext(conn))
    mocker.patch.object(
        database, "get_sqla_engine", return_value=nullcontext(mocker.MagicMock())
    )
    executed = mocker.patch.object(OracleEngineSpec, "execute")
    mocker.patch.object(OracleEngineSpec, "fetch_data", return_value=[])
    sql = "SELECT " + expr + " AS v FROM t"  # noqa: S608
    database._execute_sql_with_mutation_and_logging(sql, fetch_last_result=True)
    assert executed.call_args.args[1] == sql


def test_oracle_orders_by_select_alias() -> None:
    from superset.db_engine_specs.oracle import OracleEngineSpec

    assert OracleEngineSpec.allows_hidden_cc_in_orderby


def test_unparseable_oracle_orderby_runs_as_written() -> None:
    from superset.connectors.sqla.models import SqlaTable
    from superset.models.core import Database

    expr = "ROUND(SUM(TO_NUMBER(TRIM(X) DEFAULT 0 ON CONVERSION ERROR)), 0)"
    table = SqlaTable(
        database=Database(database_name="ora", sqlalchemy_uri="oracle://"),
        table_name="t",
    )
    assert table._process_orderby_expression(expr, 1, "oracle", "", None) == (
        f"({expr})"
    )


def test_fit_grid_width_resizes_viewport(mocker) -> None:
    from superset.dashboards import report_screenshot

    wait = mocker.patch.object(report_screenshot, "_wait_for_charts")
    page = mocker.MagicMock()
    page.viewport_size = {"width": 1600, "height": 4000}
    page.evaluate.return_value = 1568  # row width at 1600 px
    report_screenshot._fit_grid_width(page, 1448)
    page.set_viewport_size.assert_called_once_with({"width": 1480, "height": 4000})
    wait.assert_called_once()

    page.reset_mock()
    report_screenshot._fit_grid_width(page, None)
    page.set_viewport_size.assert_not_called()


def _fake_holder(mocker, crop_bottom):
    calls: list[str] = []
    holder = mocker.MagicMock()
    holder.count.return_value = 1
    holder.is_visible.return_value = True

    def evaluate(js):
        from superset.dashboards import report_screenshot

        calls.append("strip" if js == report_screenshot.STRIP_CHART_CHROME else "crop?")
        return crop_bottom if js == report_screenshot.CROP_BOTTOM else None

    holder.evaluate.side_effect = evaluate
    holder.screenshot.side_effect = lambda **_: calls.append("shot") or b"png"
    holder.bounding_box.return_value = {"x": 10, "y": 20, "width": 960, "height": 360}
    element = mocker.MagicMock()
    element.get_attribute.return_value = "Chart"
    element.locator.return_value = holder
    page = mocker.MagicMock()
    page.locator.return_value.all.return_value = [element]
    page.screenshot.side_effect = lambda **_: calls.append("page-shot") or b"png"
    return page, holder, calls


def test_chart_frame_is_stripped_before_the_shot(mocker) -> None:
    from superset.dashboards import report_screenshot

    page, holder, calls = _fake_holder(mocker, None)
    charts: dict = {}
    report_screenshot._capture_visible_charts(page, charts)
    assert calls == ["strip", "crop?", "shot"]
    assert charts["Chart"]["height"] == 360


def test_chart_image_is_cut_below_word_export_crop(mocker) -> None:
    from superset.dashboards import report_screenshot

    page, holder, calls = _fake_holder(mocker, 280.4)
    charts: dict = {}
    report_screenshot._capture_visible_charts(page, charts)
    assert calls == ["strip", "crop?", "page-shot"]
    clip = page.screenshot.call_args.kwargs["clip"]
    assert clip == {"x": 10, "y": 20, "width": 960, "height": 288.4}
    assert charts["Chart"]["height"] == 288
    assert ".word-export-hide" in report_screenshot.EXPORT_ONLY_CSS


def test_capture_class_and_css_reapplied_each_round(mocker) -> None:
    from superset.dashboards import report_screenshot

    page, holder, calls = _fake_holder(mocker, None)
    report_screenshot._capture_visible_charts(page, {})
    page.evaluate.assert_called_with(
        report_screenshot.MARK_CAPTURE,
        [report_screenshot.CAPTURE_CLASS, report_screenshot.EXPORT_ONLY_CSS],
    )


def test_chart_pictures_fit_inside_template_cells() -> None:
    """Chart images fit the cell content box (cell minus its margins) and
    carry zero wrap distances, so LibreOffice keeps them inside the cell."""
    import base64
    import io
    import re
    import zipfile

    from PIL import Image

    from superset.dashboards.report_context import build_template_context
    from superset.dashboards.word_export import build_template_word_document

    buf = io.BytesIO()
    Image.new("RGB", (716, 552), (200, 30, 30)).save(buf, "PNG")
    image = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
    name = "1. Tỷ lệ giao dịch thành công Umoney"
    out = build_template_word_document(
        [{"name": name, "image": image, "width": 716, "height": 552}],
        "docker/unitel/templates/TMPL_RP_DAY.docx",
        build_template_context("day", "2026-12-01", "2026-12-21"),
    )
    xml = zipfile.ZipFile(io.BytesIO(out)).read("word/document.xml").decode()
    cells = [
        c for c in re.findall(r"<w:tc>.*?</w:tc>", xml, re.S) if 'name="Picture' in c
    ]
    assert cells
    for cell in cells:
        width = int(re.search(r'<w:tcW w:w="(\d+)"', cell).group(1))
        extent = int(re.search(r'<wp:extent cx="(\d+)"', cell).group(1))
        assert extent <= (width - 2 * 108) * 635
        assert 'distL="0" distR="0"' in cell
