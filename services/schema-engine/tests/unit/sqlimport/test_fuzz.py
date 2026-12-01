"""Property-based fuzzing of the SQL import (feature 007; FR-010, FR-034, FR-053, SC-005).

For any text, the import either refuses it (`ImportRefusedError`) or returns a valid canonical
document with a report whose items are ordered by line and carry valid codes; it never raises
anything else, and it stays fast. Inputs mix SQL keywords, punctuation, quotes, comment and
dollar-quote markers so the lexer's and parser's edge paths are reached, not just random bytes.
"""

import json
import time

from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from schema_engine.document.parse import parse_document
from schema_engine.sqlimport import import_sql
from schema_engine.sqlimport.limits import ImportRefusedError

_FRAGMENTS = [
    "CREATE", "TABLE", "INDEX", "UNIQUE", "ALTER", "ADD", "CONSTRAINT", "PRIMARY", "KEY",
    "FOREIGN", "REFERENCES", "ON", "DELETE", "UPDATE", "CASCADE", "SET", "NULL", "NOT",
    "DEFAULT", "GENERATED", "ALWAYS", "BY", "AS", "IDENTITY", "CHECK", "USING", "btree",
    "BEGIN", "COMMIT", "public", ".", "t", "u", "id", "a_id", "int", "bigint", "varchar",
    "numeric", "text", "serial", "timestamp", "with", "time", "zone", "(", ")", ",", ";",
    "'", "''", '"', "$$", "$a$", "--", "/*", "*/", "\n", "\r\n", " ", "0", "12", "-1", "1.5",
    "now()", "E'\\n'", "[]", "::", "\U0001f600", "Ä",
]  # fmt: skip

sql_like = st.lists(st.sampled_from(_FRAGMENTS), max_size=120).map(" ".join)
any_text = st.text(max_size=400)


def _check(text: str) -> None:
    started = time.monotonic()
    try:
        result = import_sql(text.encode("utf-8", errors="surrogatepass"))
    except ImportRefusedError:
        return
    assert time.monotonic() - started < 3.0
    parse_document(json.dumps(result.document).encode())
    lines = [(int(str(i["line"])), int(str(i.get("column") or 0))) for i in result.report]
    assert lines == sorted(lines)
    for item in result.report:
        assert str(item["code"]).startswith("SF-I0")
        assert item["severity"] in ("skipped", "changed", "error")
        assert int(str(item["line"])) >= 1


@settings(max_examples=400, deadline=None, suppress_health_check=[HealthCheck.too_slow])
@given(sql_like)
def test_sql_like_input_never_crashes(text: str) -> None:
    _check(text)


@settings(max_examples=200, deadline=None)
@given(any_text)
def test_arbitrary_text_never_crashes(text: str) -> None:
    _check(text)


@settings(max_examples=100, deadline=None)
@given(st.lists(st.sampled_from(["CREATE TABLE t (", "a int", ",", ")", ";"]), max_size=200))
def test_table_shapes_never_crash(parts: list[str]) -> None:
    _check(" ".join(parts))
