"""T004 - T006, T008, T009 (feature 007; FR-011, FR-018, FR-036, FR-050 - FR-053): the lexer,
the limits, the report, IDs and statement splitting."""

import re

import pytest

from schema_engine.sqlimport.ids import IdFactory
from schema_engine.sqlimport.lexer import Kind, tokenize
from schema_engine.sqlimport.limits import (
    MAX_BYTES,
    MAX_STATEMENTS,
    Deadline,
    ImportRefusedError,
    ImportTimeoutError,
    decode,
)
from schema_engine.sqlimport.report import SEVERITY, Code, Report, clip
from schema_engine.sqlimport.statements import split


def kinds(text: str) -> list[tuple[Kind, str]]:
    return [(t.kind, t.value) for t in tokenize(text).tokens]


# ---- lexer -------------------------------------------------------------------------------------


def test_every_token_kind() -> None:
    assert kinds("CREATE \"My T\" 'it''s' 12.5e3 ( ) , ; . :: <=") == [
        (Kind.WORD, "create"),
        (Kind.QUOTED, "My T"),
        (Kind.STRING, "it's"),
        (Kind.NUMBER, "12.5e3"),
        (Kind.OP, "("),
        (Kind.OP, ")"),
        (Kind.OP, ","),
        (Kind.OP, ";"),
        (Kind.OP, "."),
        (Kind.OP, "::"),
        (Kind.OP, "<="),
    ]


def test_quoted_identifier_doubled_quotes() -> None:
    assert kinds('"a""b"') == [(Kind.QUOTED, 'a"b')]


def test_e_strings_unescape() -> None:
    assert kinds(r"E'a\nb\'c'") == [(Kind.STRING, "a\nb'c")]


@pytest.mark.parametrize("text", ["$$ a; 'b' $$", "$fn$ x; $$ y $fn$"])
def test_dollar_quotes_hide_semicolons(text: str) -> None:
    tokens = tokenize(text).tokens
    assert [t.kind for t in tokens] == [Kind.STRING]


def test_comments_and_nesting() -> None:
    assert kinds("a -- b ; c\n/* d /* e */ ; */ f") == [(Kind.WORD, "a"), (Kind.WORD, "f")]


def test_operator_stops_at_a_comment() -> None:
    assert kinds("a =-- comment\nb") == [(Kind.WORD, "a"), (Kind.OP, "="), (Kind.WORD, "b")]


def test_lines_and_utf16_columns() -> None:
    tokens = tokenize("a\r\n  b\rc\n\U0001f600 d").tokens
    assert [(t.value, t.line, t.column) for t in tokens] == [
        ("a", 1, 1),
        ("b", 2, 3),
        ("c", 3, 1),
        ("\U0001f600", 4, 1),
        ("d", 4, 4),  # the emoji is two UTF-16 code units
    ]


def test_unquoted_names_fold_to_lowercase() -> None:
    assert kinds("ÄBC Öl") == [(Kind.WORD, "äbc"), (Kind.WORD, "öl")]


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("'abc", "unterminated string"),
        ('"abc', "unterminated quoted identifier"),
        ("$x$ abc", "unterminated dollar-quoted string"),
        ("/* abc", "unterminated comment"),
    ],
)
def test_unterminated_constructs_become_one_error_token(text: str, message: str) -> None:
    tokens = tokenize("x " + text).tokens
    assert tokens[-1].kind is Kind.ERROR
    assert tokens[-1].value == message
    assert tokens[-1].column == 3


# ---- limits ------------------------------------------------------------------------------------


def test_size_limit() -> None:
    assert decode(b"a" * MAX_BYTES) == "a" * MAX_BYTES
    with pytest.raises(ImportRefusedError) as error:
        decode(b"a" * (MAX_BYTES + 1))
    assert error.value.reason == "TOO_LARGE"


@pytest.mark.parametrize(
    ("data", "reason"),
    [
        (b"\xff\xfe", "INVALID_UTF8"),
        (b"\xed\xa0\x80", "INVALID_UTF8"),  # an encoded lone surrogate
        (b"a\x00b", "CONTAINS_NUL"),
    ],
)
def test_encoding_refusals(data: bytes, reason: str) -> None:
    with pytest.raises(ImportRefusedError) as error:
        decode(data)
    assert error.value.reason == reason


def test_bom_is_dropped() -> None:
    assert decode("﻿CREATE".encode()) == "CREATE"


def test_statement_cap_counts_empty_statements() -> None:
    _, count = split(tokenize(";" * MAX_STATEMENTS).tokens)
    assert count == MAX_STATEMENTS
    with pytest.raises(ImportRefusedError) as error:
        split(tokenize(";" * (MAX_STATEMENTS + 1)).tokens)
    assert error.value.reason == "TOO_MANY_STATEMENTS"


def test_deadline() -> None:
    now = [0.0]
    deadline = Deadline(3.0, clock=lambda: now[0])
    deadline.check()
    now[0] = 3.5
    with pytest.raises(ImportTimeoutError):
        deadline.check()


def test_deeply_nested_comment_is_an_error() -> None:
    tokens = tokenize("/*" * 65 + "*/" * 65).tokens
    assert tokens[0].kind is Kind.ERROR


# ---- statements --------------------------------------------------------------------------------


def test_split_keeps_semicolons_in_strings() -> None:
    statements, count = split(tokenize("a ';' b; ; c $$;$$").tokens)
    assert count == 3
    assert [[t.value for t in s.tokens] for s in statements] == [["a", ";", "b"], ["c", ";"]]


# ---- report and IDs ----------------------------------------------------------------------------


def test_every_code_has_a_severity() -> None:
    assert set(SEVERITY) == set(Code)
    assert [c.value for c in Code] == [f"SF-I0{n:02d}" for n in range(1, 17)]


def test_report_orders_by_line_then_column_and_clips() -> None:
    report = Report()
    report.add(Code.CLAUSE_SKIPPED, 3, "c")
    report.add(Code.SYNTAX_ERROR, 1, "x" * 400, column=9)
    report.add(Code.STATEMENT_SKIPPED, 1, "a", column=2)
    items = report.items()
    assert [(i.line, i.column) for i in items] == [(1, 2), (1, 9), (3, None)]
    assert len(str(items[1].as_json()["message"])) == 300
    assert clip("abc", 2) == "a…"


def test_ids_are_canonical_and_increase() -> None:
    ids = IdFactory(now_ms=lambda: 1_700_000_000_000, random_bits=lambda _bits: 7)
    a, b = ids.new_id("tbl"), ids.new_id("tbl")
    assert re.fullmatch(r"tbl_[0-9A-HJKMNP-TV-Z]{26}", a)
    assert a < b
