"""Feature 012 (spec FR-001 - FR-011): SQL Server (T-SQL) scripts read with the SQL Server rules.

Bracket identifiers, `GO` batches, statements without `;`, the type and default mappings, CREATE
TABLE / ALTER TABLE / CREATE INDEX, every skipped statement and clause with its line, and the
dialect choice (auto, postgresql, sqlserver).
"""

from typing import Any

import pytest

from schema_engine.sqlimport import import_sql
from schema_engine.sqlimport.lexer import Kind, tokenize
from schema_engine.sqlimport.limits import ImportRefusedError
from schema_engine.sqlimport.tsql import pg_type, split


def run(sql: str, dialect: str = "sqlserver") -> tuple[dict[str, Any], list[dict[str, Any]]]:
    result = import_sql(sql.encode(), dialect=dialect)
    return result.document, result.report


def tables(document: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {t["name"]: t for t in document["schema"]["tables"]}


def columns(table: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {c["name"]: c for c in table["columns"]}


def items(report: list[dict[str, Any]]) -> list[tuple[str, int, str]]:
    return [(i["code"], i["line"], i["message"]) for i in report]


def statement_count(sql: str) -> int:
    return len(split(tokenize(sql, brackets=True).tokens, sql)[0])


# ---- lexer and splitting ---------------------------------------------------------------------


def test_bracket_names_are_quoted_tokens() -> None:
    tokens = tokenize("[Order Details] [a]]b] [int]", brackets=True).tokens
    assert [(t.kind, t.value) for t in tokens] == [
        (Kind.QUOTED, "Order Details"),
        (Kind.QUOTED, "a]b"),
        (Kind.QUOTED, "int"),
    ]
    # PostgreSQL mode keeps brackets as punctuation (arrays).
    assert tokenize("int[]").tokens[1].value == "["


def test_an_unterminated_bracket_is_a_syntax_error() -> None:
    _, report = run("CREATE TABLE [a (id int)")
    assert [i["code"] for i in report] == ["SF-I006"]


@pytest.mark.parametrize(
    ("sql", "count"),
    [
        ("CREATE TABLE a (id int)\nGO\nCREATE TABLE b (id int)\nGO", 2),
        ("CREATE TABLE a (id int)\nGO 5\nCREATE TABLE b (id int)", 2),
        ("CREATE TABLE a (id int)\n  go -- next\nCREATE TABLE b (id int)", 2),
        # T-SQL needs no `;`: a new statement starts at CREATE, SET, ALTER TABLE, …
        ("SET NOCOUNT ON\nCREATE TABLE a (id int)\nCREATE TABLE b (id int)", 3),
        ("CREATE TABLE a (id int); CREATE TABLE b (id int);", 2),
        # Not a new statement: ON DELETE SET NULL, ALTER COLUMN, DROP CONSTRAINT.
        ("CREATE TABLE a (p int REFERENCES b (id) ON DELETE SET NULL)", 1),
        ("ALTER TABLE a ALTER COLUMN x int", 1),
        ("ALTER TABLE a DROP CONSTRAINT x", 1),
        ("UPDATE a SET x = 1", 1),
    ],
)
def test_batches_and_statements(sql: str, count: int) -> None:
    assert statement_count(sql) == count


def test_a_procedure_batch_is_one_statement_even_with_semicolons() -> None:
    sql = (
        "CREATE PROCEDURE p AS\nBEGIN\n  SET NOCOUNT ON;\n  SELECT 1;\n  CREATE TABLE x (id int);\n"
        "END\nGO\nCREATE OR ALTER VIEW v AS SELECT 1 AS a;\nGO\nCREATE TABLE t (id int)\nGO"
    )
    assert statement_count(sql) == 3
    document, report = run(sql)
    assert list(tables(document)) == ["t"]
    assert items(report) == [
        ("SF-I001", 1, "`CREATE PROCEDURE p` isn't imported."),
        ("SF-I001", 8, "`CREATE OR ALTER VIEW v` isn't imported."),
    ]


# ---- types and defaults ----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("written", "data_type", "length", "precision", "scale"),
    [
        ("nvarchar(100)", "varchar", 100, None, None),
        ("varchar(32)", "varchar", 32, None, None),
        ("nvarchar(max)", "text", None, None, None),
        ("varchar(MAX)", "text", None, None, None),
        ("[nvarchar](200)", "varchar", 200, None, None),
        ("varchar", "varchar", 1, None, None),
        ("nchar(2)", "char", 2, None, None),
        ("char(10)", "char", 10, None, None),
        ("ntext", "text", None, None, None),
        ("text", "text", None, None, None),
        ("bit", "boolean", None, None, None),
        ("tinyint", "smallint", None, None, None),
        ("smallint", "smallint", None, None, None),
        ("int", "integer", None, None, None),
        ("INT", "integer", None, None, None),
        ("bigint", "bigint", None, None, None),
        ("decimal(18, 2)", "decimal", None, 18, 2),
        ("decimal", "decimal", None, 18, 0),
        ("numeric(9,3)", "numeric", None, 9, 3),
        ("money", "numeric", None, 19, 4),
        ("smallmoney", "numeric", None, 10, 4),
        ("datetime", "timestamp", None, None, None),
        ("datetime2(7)", "timestamp", None, None, None),
        ("smalldatetime", "timestamp", None, None, None),
        ("datetimeoffset(3)", "timestamptz", None, None, None),
        ("date", "date", None, None, None),
        ("time(7)", "time", None, None, None),
        ("uniqueidentifier", "uuid", None, None, None),
        ("varbinary(max)", "bytea", None, None, None),
        ("varbinary(16)", "bytea", None, None, None),
        ("binary(8)", "bytea", None, None, None),
        ("image", "bytea", None, None, None),
        ("float", "double precision", None, None, None),
        ("float(24)", "real", None, None, None),
        ("real", "real", None, None, None),
        ("national character varying(20)", "varchar", 20, None, None),
    ],
)
def test_type_mapping(
    written: str, data_type: str, length: int | None, precision: int | None, scale: int | None
) -> None:
    document, report = run(f"CREATE TABLE t (c {written})")
    column = document["schema"]["tables"][0]["columns"][0]
    assert (column["dataType"], column["length"], column["precision"], column["scale"]) == (
        data_type,
        length,
        precision,
        scale,
    )
    assert report == []  # the documented mapping is not reported


@pytest.mark.parametrize("written", ["xml", "sql_variant", "geography", "timestamp", "rowversion"])
def test_other_types_become_text_with_sf_i003(written: str) -> None:
    document, report = run(f"CREATE TABLE t (c {written})")
    assert document["schema"]["tables"][0]["columns"][0]["dataType"] == "text"
    assert [i["code"] for i in report] == ["SF-I003"]


def test_pg_type_keeps_unknown_names_unknown() -> None:
    assert pg_type(("jsonb",), ()) == (("sql server jsonb",), ())


@pytest.mark.parametrize(
    ("column", "default", "expected"),
    [
        ("datetime", "(getdate())", "now()"),
        ("datetime2", "(sysdatetime())", "now()"),
        ("datetime", "CURRENT_TIMESTAMP", "now()"),
        ("uniqueidentifier", "(newid())", "gen_random_uuid()"),
        ("int", "((0))", "0"),
        ("int", "((-5))", "-5"),
        ("decimal(9,2)", "((1.5))", "1.5"),
        ("varchar(10)", "('x')", "'x'"),
        ("nvarchar(10)", "(N'it''s')", "'it''s'"),
        ("bit", "((0))", "false"),
        ("bit", "((1))", "true"),
        ("int", "NULL", "null"),
    ],
)
def test_defaults(column: str, default: str, expected: str) -> None:
    document, report = run(f"CREATE TABLE t (c {column} NULL DEFAULT {default})")
    assert document["schema"]["tables"][0]["columns"][0]["default"] == expected
    assert report == []


@pytest.mark.parametrize(
    "default", ["(dateadd(day,(1),getdate()))", "(newsequentialid())", "((2))", "(suser_sname())"]
)
def test_other_defaults_are_removed_with_sf_i005(default: str) -> None:
    sql = f"CREATE TABLE t (c bit DEFAULT {default})"
    document, report = run(sql)
    assert document["schema"]["tables"][0]["columns"][0]["default"] is None
    assert [(i["code"], i["line"], i["column"]) for i in report] == [
        ("SF-I005", 1, sql.index(default) + 1)
    ]


# ---- CREATE TABLE ----------------------------------------------------------------------------


def test_an_ssms_table() -> None:
    sql = """CREATE TABLE [dbo].[Customer](
	[CustomerId] [int] IDENTITY(1,1) NOT NULL,
	[Email] [nvarchar](256) NOT NULL,
 CONSTRAINT [PK_Customer] PRIMARY KEY CLUSTERED
(
	[CustomerId] ASC
)WITH (PAD_INDEX = OFF) ON [PRIMARY]
) ON [PRIMARY] TEXTIMAGE_ON [PRIMARY]
GO"""
    document, report = run(sql, dialect="auto")
    customer = tables(document)["Customer"]
    assert list(columns(customer)) == ["CustomerId", "Email"]
    assert columns(customer)["CustomerId"]["identity"] is True
    assert customer["primaryKey"]["name"] == "PK_Customer"
    assert [(i["code"], i["line"], i["message"]) for i in report] == [
        ("SF-I002", 7, "`WITH (PAD_INDEX = OFF)` isn't imported."),
        ("SF-I002", 7, "`ON [PRIMARY]` isn't imported."),
        ("SF-I002", 8, "`ON [PRIMARY]` isn't imported."),
        ("SF-I002", 8, "`TEXTIMAGE_ON [PRIMARY]` isn't imported."),
    ]


def test_names_keep_their_case_and_references_match_without_it() -> None:
    sql = (
        "CREATE TABLE Parent (ParentId int PRIMARY KEY)\n"
        "CREATE TABLE [Child] ([ChildId] int, [parentid] int REFERENCES [PARENT] ([PARENTID]))\n"
        "CREATE INDEX IX ON child (PARENTID)"
    )
    document, report = run(sql)
    assert report == []
    assert list(tables(document)) == ["Parent", "Child"]
    assert list(columns(tables(document)["Child"])) == ["ChildId", "parentid"]
    assert len(document["schema"]["foreignKeys"]) == 1
    assert len(tables(document)["Child"]["indexes"]) == 1


def test_column_constraints_and_clauses() -> None:
    sql = (
        "CREATE TABLE t (\n"
        "  id int IDENTITY NOT NULL CONSTRAINT [PK_t] PRIMARY KEY NONCLUSTERED,\n"
        "  code varchar(5) COLLATE Latin1_General_CI_AS NOT NULL UNIQUE,\n"
        "  g uniqueidentifier ROWGUIDCOL NOT NULL,\n"
        "  n int CHECK (n > 0),\n"
        "  total AS (n * 2) PERSISTED\n"
        ")"
    )
    document, report = run(sql)
    t = tables(document)["t"]
    assert list(columns(t)) == ["id", "code", "g", "n"]
    assert t["primaryKey"]["name"] == "PK_t"
    assert len(t["uniqueConstraints"]) == 1
    assert [(i["code"], i["line"], i["message"]) for i in report] == [
        ("SF-I002", 3, "`COLLATE Latin1_General_CI_AS` isn't imported."),
        ("SF-I002", 4, "`ROWGUIDCOL` isn't imported."),
        ("SF-I002", 5, "`CHECK (n > 0)` isn't imported."),
        ("SF-I002", 6, "The computed column `total AS (n * 2) PERSISTED` isn't imported."),
    ]


def test_identity_options_and_identity_on_a_decimal() -> None:
    document, report = run("CREATE TABLE t (a bigint IDENTITY(100, 5), b decimal(18,0) IDENTITY)")
    cols = columns(tables(document)["t"])
    assert cols["a"]["identity"] is True
    assert cols["b"]["identity"] is False
    assert [i["code"] for i in report] == ["SF-I014", "SF-I014"]


def test_other_schemas_are_skipped_with_sf_i010() -> None:
    document, report = run("CREATE TABLE [sales].[t] (id int)\nGO\nCREATE TABLE db.dbo.u (id int)")
    assert document["schema"]["tables"] == []
    assert [(i["code"], i["line"]) for i in report] == [("SF-I010", 1), ("SF-I010", 3)]


# ---- ALTER TABLE -----------------------------------------------------------------------------


def test_alter_table_foreign_keys_defaults_and_check_constraint() -> None:
    sql = """CREATE TABLE [dbo].[Customer] ([CustomerId] int NOT NULL PRIMARY KEY, [Active] bit)
GO
CREATE TABLE [dbo].[Order] ([OrderId] int NOT NULL PRIMARY KEY, [CustomerId] int NULL)
GO
ALTER TABLE [dbo].[Order]  WITH CHECK ADD  CONSTRAINT [FK_Order_Customer] FOREIGN KEY([CustomerId])
REFERENCES [dbo].[Customer] ([CustomerId])
ON DELETE SET NULL
ON UPDATE CASCADE
GO
ALTER TABLE [dbo].[Order] CHECK CONSTRAINT [FK_Order_Customer]
GO
ALTER TABLE [dbo].[Customer] ADD  CONSTRAINT [DF_Customer_Active]  DEFAULT ((1)) FOR [Active]
GO
ALTER TABLE [dbo].[Order] WITH NOCHECK ADD CONSTRAINT [UQ_Order] UNIQUE ([OrderId], [CustomerId])
GO
ALTER TABLE [dbo].[Order] ADD [Note] nvarchar(10) NULL
GO
ALTER TABLE [dbo].[Missing] ADD CONSTRAINT [DF_x] DEFAULT (0) FOR [x]
GO"""
    document, report = run(sql, dialect="auto")
    (fk,) = document["schema"]["foreignKeys"]
    assert (fk["name"], fk["onDelete"], fk["onUpdate"]) == (
        "FK_Order_Customer",
        "SET NULL",
        "CASCADE",
    )
    assert columns(tables(document)["Customer"])["Active"]["default"] == "true"
    assert tables(document)["Order"]["uniqueConstraints"][0]["name"] == "UQ_Order"
    assert [(i["code"], i["line"]) for i in report] == [
        ("SF-I001", 10),  # CHECK CONSTRAINT
        ("SF-I002", 14),  # WITH NOCHECK
        ("SF-I002", 16),  # ADD [Note] …
        ("SF-I008", 18),  # the default's table isn't in the script
    ]


# ---- CREATE INDEX ----------------------------------------------------------------------------


def test_indexes() -> None:
    sql = """CREATE TABLE t (a int, b int, c int)
GO
CREATE UNIQUE NONCLUSTERED INDEX [IX_a] ON [dbo].[t] ([a] ASC) WITH (ONLINE = OFF) ON [PRIMARY]
GO
CREATE CLUSTERED INDEX IX_b ON t (b DESC) INCLUDE (c)
GO
CREATE INDEX IX_c ON t (c) WHERE (c IS NOT NULL)
GO
CREATE NONCLUSTERED COLUMNSTORE INDEX IX_cs ON t (a, b)
GO"""
    document, report = run(sql)
    assert [(i["name"], i["unique"]) for i in tables(document)["t"]["indexes"]] == [
        ("IX_a", True),
        ("IX_b", False),
    ]
    assert [(i["code"], i["line"]) for i in report] == [
        ("SF-I002", 3),  # WITH (…)
        ("SF-I002", 3),  # ON [PRIMARY]
        ("SF-I002", 5),  # DESC
        ("SF-I002", 5),  # INCLUDE
        ("SF-I002", 7),  # WHERE: not created
        ("SF-I001", 9),  # columnstore
    ]


# ---- skipped statements and errors -----------------------------------------------------------


def test_every_other_statement_is_reported_with_its_line() -> None:
    sql = (
        "USE [Shop]\nGO\nSET ANSI_NULLS ON\nGO\nCREATE TRIGGER [dbo].[trg] ON [dbo].[t]"
        " AFTER INSERT AS\nBEGIN\n SET NOCOUNT ON;\nEND\nGO\nGRANT SELECT ON t TO r\nGO\n"
        "INSERT INTO t VALUES (1)\nPRINT 'done'\nGO\nBEGIN TRANSACTION\nCOMMIT\n"
    )
    document, report = run(sql)
    assert document["schema"]["tables"] == []
    # Feature 014: the INSERT on line 12 is read as a row, not skipped.
    assert [i["table"] for i in import_sql(sql.encode(), dialect="sqlserver").inserts] == ["t"]
    assert items(report) == [
        ("SF-I001", 1, "`USE [Shop]` isn't imported."),
        ("SF-I001", 3, "`SET ANSI_NULLS ON` isn't imported."),
        ("SF-I001", 5, "`CREATE TRIGGER [dbo].[trg]` isn't imported."),
        ("SF-I001", 10, "`GRANT SELECT ON t TO r` isn't imported."),
        ("SF-I001", 13, "`PRINT 'done'` isn't imported."),
        ("SF-I001", 15, "`BEGIN TRANSACTION` isn't imported."),
        ("SF-I001", 16, "`COMMIT` isn't imported."),
    ]


def test_parsing_goes_on_after_a_syntax_error() -> None:
    document, report = run("CREATE TABLE a (id int,)\nGO\nCREATE TABLE b (id int)\nGO")
    assert list(tables(document)) == ["b"]
    assert [(i["code"], i["line"]) for i in report] == [("SF-I006", 1)]


# ---- dialect choice --------------------------------------------------------------------------


def test_auto_reads_postgresql_as_before() -> None:
    sql = "CREATE TABLE a (id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, t text[]);"
    auto = import_sql(sql.encode())
    postgresql = import_sql(sql.encode(), dialect="postgresql")
    assert auto.dialect == postgresql.dialect == "postgresql"
    assert auto.report == postgresql.report
    assert auto.summary == postgresql.summary


def test_auto_reads_t_sql_with_the_sql_server_rules() -> None:
    result = import_sql(b"CREATE TABLE [a] ([id] int)")
    assert result.dialect == "sqlserver"
    assert [t["name"] for t in result.document["schema"]["tables"]] == ["a"]


def test_postgresql_chosen_for_t_sql_keeps_sf_i015() -> None:
    result = import_sql(b"CREATE TABLE [a] ([id] int)", dialect="postgresql")
    assert result.dialect == "postgresql"
    assert [i["code"] for i in result.report] == ["SF-I015", "SF-I001"]


def test_sqlserver_chosen_reads_any_script_with_the_sql_server_rules() -> None:
    result = import_sql(b"CREATE TABLE a (id int PRIMARY KEY)", dialect="sqlserver")
    assert result.dialect == "sqlserver"
    assert result.report == []


def test_an_unknown_dialect_is_refused() -> None:
    with pytest.raises(ImportRefusedError) as refused:
        import_sql(b"CREATE TABLE a (id int)", dialect="oracle")
    assert refused.value.reason == "UNKNOWN_DIALECT"
