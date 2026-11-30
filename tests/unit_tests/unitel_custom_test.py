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
