"""The libpg_query binding (feature 018, ADR-0018 decision 10)."""

import json

import pytest

from schema_engine.sqlparse import pg_query


def _varint(value: int) -> bytes:
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        if value:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def _token(start: int, end: int, token: int, kind: int) -> bytes:
    body = (
        b"\x08"
        + _varint(start)
        + b"\x10"
        + _varint(end)
        + b"\x20"
        + _varint(token)
        + b"\x28"
        + _varint(kind)
    )
    return b"\x12" + _varint(len(body)) + body


def test_scan_result_decoder_reads_tokens_and_skips_the_version() -> None:
    buffer = b"\x08" + _varint(170007) + _token(0, 6, 728, 4) + _token(7, 300, 59, 0)
    assert pg_query.decode_scan_result(buffer) == [(0, 6, 728, 4), (7, 300, 59, 0)]


def test_scan_result_decoder_refuses_truncated_input() -> None:
    with pytest.raises(ValueError):
        pg_query.decode_scan_result(b"\x12\x05\x08")


def test_missing_library_is_reported(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(pg_query, "_library", None)
    monkeypatch.setenv("SF_PG_QUERY_LIB", "/nonexistent/libpg_query.so")
    with pytest.raises(pg_query.LibraryUnavailableError):
        pg_query.parse_sql_json("SELECT 1")
    assert pg_query.available() is False


@pytest.mark.pg_query
def test_parse_returns_the_json_tree_of_the_pinned_grammar() -> None:
    tree = json.loads(pg_query.parse_sql_json("SELECT a FROM t"))
    assert tree["version"] == pg_query.PG_VERSION_NUM
    assert "SelectStmt" in tree["stmts"][0]["stmt"]


@pytest.mark.pg_query
def test_parse_error_position_is_a_zero_based_character_index() -> None:
    sql = "SELECT 'é😀' FROM WHERE"
    with pytest.raises(pg_query.ParseError) as raised:
        pg_query.parse_sql_json(sql)
    message, location = raised.value.args
    assert "syntax error" in message
    assert location == sql.index("WHERE")


@pytest.mark.pg_query
def test_scan_offsets_are_characters_not_bytes() -> None:
    sql = "SELECT 'é😀', x FROM t"
    tokens = pg_query.scan(sql)
    names = [t.name for t in tokens]
    assert names[:2] == ["SELECT", "SCONST"]
    from_token = next(t for t in tokens if t.name == "FROM")
    assert from_token.start == sql.index("FROM")
    assert from_token.end == sql.index("FROM") + 4
    assert from_token.kind == "RESERVED_KEYWORD"


@pytest.mark.pg_query
def test_nul_is_refused_before_the_c_call() -> None:
    with pytest.raises(pg_query.ParseError):
        pg_query.parse_sql_json("SELECT 1\x00; DROP TABLE t")
