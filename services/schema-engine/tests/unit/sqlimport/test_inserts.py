"""Feature 014 (FR-001 – FR-012): `INSERT … VALUES` statements read as rows.

Literal values only (numbers, strings with `''`, `E'…'`, `N'…'`, true/false, NULL, DEFAULT), an
optional column list, several rows per statement, the 1,000-row cap per table, and every form that
isn't read (INSERT … SELECT, DEFAULT VALUES, ON CONFLICT, RETURNING, OUTPUT, expressions) reported
with its line. Also the shop sample: schema plus seed, all 200 rows.
"""

from pathlib import Path
from typing import Any

import pytest

from schema_engine.sqlimport import import_sql

SAMPLES = Path(__file__).resolve().parents[5] / "samples" / "shop-test"


def run(sql: str, dialect: str = "auto") -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    result = import_sql(sql.encode(), dialect=dialect)
    return result.inserts, result.report


def values(inserts: list[dict[str, Any]]) -> list[list[Any]]:
    return [row["values"] for insert in inserts for row in insert["rows"]]


def test_literals_are_read_as_text_null_or_default() -> None:
    inserts, report = run(
        "CREATE TABLE t (a int, b text, c boolean, d numeric, e text);\n"
        "INSERT INTO t (a, b, c, d, e) VALUES (-7, 'O''Brien', true, 12.50, NULL),\n"
        "  (+3, E'tab\\there', FALSE, 1e3, DEFAULT);"
    )
    assert report == []
    assert inserts == [
        {
            "table": "t",
            "line": 2,
            "column": 1,
            "columns": ["a", "b", "c", "d", "e"],
            "rows": [
                {"line": 2, "values": ["-7", "O'Brien", "true", "12.50", None]},
                {"line": 3, "values": ["3", "tab\there", "false", "1e3", {"default": True}]},
            ],
        }
    ]


def test_column_list_may_be_omitted_and_names_keep_their_rules() -> None:
    inserts, _ = run('INSERT INTO public."Order" VALUES (1, $$x$$);\nINSERT INTO Item VALUES (2);')
    assert [(i["table"], i["columns"]) for i in inserts] == [("Order", None), ("item", None)]
    assert values(inserts) == [["1", "x"], ["2"]]


def test_sql_server_strings_brackets_and_go() -> None:
    inserts, report = run(
        "CREATE TABLE [dbo].[Customer] ([Id] int NOT NULL, [Name] nvarchar(40))\nGO\n"
        "INSERT INTO [dbo].[Customer] ([Id], [Name]) VALUES (1, N'Zoë'), (2, 'O''Neil')\nGO\n"
        "INSERT [Customer] VALUES (3, NULL)\nGO\n"
    )
    assert report == []
    assert [(i["table"], i["columns"], i["line"]) for i in inserts] == [
        ("Customer", ["Id", "Name"], 3),
        ("Customer", None, 5),
    ]
    assert values(inserts) == [["1", "Zoë"], ["2", "O'Neil"], ["3", None]]


@pytest.mark.parametrize(
    ("sql", "reason"),
    [
        ("INSERT INTO t SELECT * FROM s;", "INSERT … SELECT isn't imported"),
        ("INSERT INTO t (a) SELECT 1;", "INSERT … SELECT isn't imported"),
        ("INSERT INTO t DEFAULT VALUES;", "INSERT … DEFAULT VALUES isn't imported"),
        ("INSERT INTO t (a) VALUES (1) ON CONFLICT DO NOTHING;", "ON CONFLICT isn't imported"),
        ("INSERT INTO t (a) VALUES (1) RETURNING a;", "RETURNING isn't imported"),
        ("INSERT INTO t (a) VALUES (now());", "the value on line 2 is an expression"),
        ("INSERT INTO t (a) VALUES ('2026-01-01'::date);", "the value on line 2 is an expression"),
        ("INSERT INTO t (a) VALUES (1 + 2);", "the value on line 2 is an expression"),
    ],
)
def test_unread_forms_are_skipped_with_their_line(sql: str, reason: str) -> None:
    inserts, report = run("CREATE TABLE t (a int);\n" + sql)
    assert inserts == []
    assert [(i["code"], i["line"], i.get("element")) for i in report] == [
        ("SF-I001", 2, "table t")
    ]
    assert reason in report[0]["message"]


def test_sql_server_output_and_function_calls_are_skipped() -> None:
    inserts, report = run(
        "INSERT INTO t (a) OUTPUT inserted.a VALUES (1)\nGO\nINSERT INTO t (a) VALUES (GETDATE())\n",
        "sqlserver",
    )
    assert inserts == []
    assert [(i["code"], i["line"]) for i in report] == [("SF-I001", 1), ("SF-I001", 3)]


def test_a_broken_values_list_is_a_syntax_error_and_parsing_goes_on() -> None:
    inserts, report = run("INSERT INTO t (a) VALUES (1;\nINSERT INTO t (a) VALUES (2);")
    assert values(inserts) == [["2"]]
    assert [(i["code"], i["line"]) for i in report] == [("SF-I006", 1)]


def test_rows_beyond_1000_per_table_are_reported_once() -> None:
    rows = ",\n".join(f"({n})" for n in range(1, 1006))
    inserts, report = run(f"INSERT INTO t (a) VALUES\n{rows};\nINSERT INTO T (a) VALUES (9);")
    assert sum(len(i["rows"]) for i in inserts) == 1000
    assert [(i["code"], i["severity"], i["line"]) for i in report] == [
        ("SF-I016", "skipped", 1002)
    ]
    # `T` folds to `t` in PostgreSQL: its row counts toward the same table.
    assert "6 more rows aren't imported" in report[0]["message"]


def test_summary_counts_rows() -> None:
    result = import_sql(b"INSERT INTO t (a) VALUES (1), (2);\nINSERT INTO u (b) VALUES ('x');")
    assert result.summary["rows"] == 3
    assert result.summary["tables"] == 0


def test_shop_sample_reads_every_row() -> None:
    script = (SAMPLES / "shop-schema.sql").read_bytes() + (SAMPLES / "shop-seed.sql").read_bytes()
    result = import_sql(script)
    assert result.report == []
    assert result.summary["tables"] == 8
    assert result.summary["rows"] == 200
    counts: dict[str, int] = {}
    for insert in result.inserts:
        counts[insert["table"]] = counts.get(insert["table"], 0) + len(insert["rows"])
    assert counts == {
        "category": 8,
        "customer": 15,
        "address": 20,
        "product": 23,
        "orders": 30,
        "order_item": 68,
        "payment": 16,
        "review": 20,
    }
