"""Fuzzing the native parser through the gate (feature 018; bsd-parser-binding-plan.md).

Arbitrary text and SQL-shaped fragments must always come back as an Analysis: no crash, no
exception, and nothing allowed that isn't a single SELECT-family statement.
"""

import json

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from schema_engine.sqlparse import pg_query
from schema_engine.sqlworksheet.analyze import analyze_select
from tests.contract.sql_corpus import CORPUS, TABLES

pytestmark = pytest.mark.pg_query

FRAGMENTS = [
    "SELECT",
    "FROM",
    "users",
    "WHERE",
    "(",
    ")",
    ";",
    "'",
    "$$",
    "--",
    "/*",
    "*/",
    "UNION",
    "DELETE",
    "WITH",
    "AS",
    "pg_sleep(1)",
    "FOR UPDATE",
    "INTO",
    "$1",
    '"',
    "😀",
    "é",
    "\n",
    "1",
    ",",
    "*",
    "::regclass",
    "E'\\\\'",
    "LATERAL",
    "VALUES",
    "TABLE",
]


def _single_select(sql: str) -> bool:
    tree = json.loads(pg_query.parse_sql_json(sql))
    stmts = tree.get("stmts", [])
    return len(stmts) == 1 and "SelectStmt" in stmts[0]["stmt"]


@settings(max_examples=400, deadline=None, suppress_health_check=[HealthCheck.too_slow])
@given(st.text(max_size=400))
def test_arbitrary_text_never_crashes(sql: str) -> None:
    result = analyze_select(sql, TABLES)
    if result.allowed:
        assert _single_select(sql)


@settings(max_examples=400, deadline=None)
@given(st.lists(st.sampled_from(FRAGMENTS + [c[1] for c in CORPUS[:20]]), max_size=30))
def test_sql_fragments_never_crash(parts: list[str]) -> None:
    sql = " ".join(parts)
    result = analyze_select(sql, TABLES)
    if result.allowed:
        assert _single_select(sql)
