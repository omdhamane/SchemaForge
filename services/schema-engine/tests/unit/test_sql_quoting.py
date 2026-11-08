"""Identifier quoting (T037; FR-017, SC-008). Non-ASCII built with chr() to keep this file ASCII."""

import pytest

from schema_engine.sqlgen.quote import quote_ident

Q = '"'


@pytest.mark.parametrize("name", ["customer", "_x", "order_item", "a$b", "t1", "customer_pkey"])
def test_plain_names_stay_bare(name: str) -> None:
    assert quote_ident(name) == name


@pytest.mark.parametrize(
    ("name", "quoted"),
    [
        ("Customer", '"Customer"'),
        ("order", '"order"'),
        ("user", '"user"'),
        ("select", '"select"'),
        ("1abc", '"1abc"'),
        ("with space", '"with space"'),
        ("semi;colon", '"semi;colon"'),
        ("dash--comment", '"dash--comment"'),
        ("slash/*star*/", '"slash/*star*/"'),
        (" padded ", '" padded "'),
        ("caf" + chr(0xE9), Q + "caf" + chr(0xE9) + Q),
        (chr(0x1F600) * 2, Q + chr(0x1F600) * 2 + Q),
    ],
)
def test_names_that_need_quotes(name: str, quoted: str) -> None:
    assert quote_ident(name) == quoted


@pytest.mark.parametrize(
    ("name", "quoted"),
    [
        ('say"hi', '"say""hi"'),
        ('"', '""""'),
        ('a""b', '"a""""b"'),
        ('x"; DROP TABLE t; --', '"x""; DROP TABLE t; --"'),
    ],
)
def test_embedded_double_quotes_are_doubled(name: str, quoted: str) -> None:
    assert quote_ident(name) == quoted


@pytest.mark.parametrize("name", ['say"hi', 'x"; DROP TABLE t; --', "a;b", "--", "/*"])
def test_a_quoted_name_is_exactly_one_identifier(name: str) -> None:
    # Undo the quoting the way PostgreSQL reads it: strip the outer quotes, "" becomes ".
    quoted = quote_ident(name)
    assert quoted.startswith(Q)
    assert quoted.endswith(Q)
    inner = quoted[1:-1]
    assert Q not in inner.replace(Q + Q, "")
    assert inner.replace(Q + Q, Q) == name
