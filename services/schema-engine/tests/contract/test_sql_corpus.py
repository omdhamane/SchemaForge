"""The Phase 0 corpus as the gate's contract (feature 018, SC-003, FR-010, FR-011).

110 queries: every one must get the expected decision and first reason, and every checked
position must point at the expected text (UTF-16 offset).
"""

import pytest

from schema_engine.sqlworksheet.analyze import analyze_select
from tests.contract.sql_corpus import CORPUS, TABLES

pytestmark = pytest.mark.pg_query


def _utf16_offset(sql: str, char_index: int) -> int:
    return len(sql[:char_index].encode("utf-16-le")) // 2


def test_corpus_is_the_phase0_corpus() -> None:
    assert len(CORPUS) == 110
    assert sum(1 for _, _, expected, _ in CORPUS if expected == "allow") == 41


@pytest.mark.parametrize(("qid", "sql", "expected", "at"), CORPUS, ids=[c[0] for c in CORPUS])
def test_query_is_classified(qid: str, sql: str, expected: str, at: str | None) -> None:
    result = analyze_select(sql, TABLES)
    got = "allow" if result.allowed else result.issues[0].code
    assert got == expected, (qid, [i.message for i in result.issues])
    if at is not None and result.issues:
        position = result.issues[0].position
        assert position is not None
        assert position.offset == _utf16_offset(sql, sql.index(at)), (qid, position)


def test_line_and_column_count_utf16_units() -> None:
    sql = "SELECT '😀' AS a,\n  'é' AS b, pg_sleep(1)"
    issue = analyze_select(sql, TABLES).issues[0]
    assert issue.position is not None
    assert (issue.position.line, issue.position.column) == (2, 13)
