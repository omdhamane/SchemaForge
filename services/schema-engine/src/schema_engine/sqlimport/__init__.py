"""SQL import: PostgreSQL or SQL Server DDL text → canonical model and report (features 007, 012).

Feature 014: `INSERT … VALUES` statements come back as `inserts` (table name, column names and
literal values per row, with lines); the editor matches them to tables and runs the data checks.

Never executes SQL and never connects to a database (Constitution IV.3): the script is decoded,
tokenized, split and parsed as text within the limits of `limits.py`.

`dialect`: `auto` (the default) reads a script with SQL Server signals (`dialect.tsql_line`) with
the SQL Server rules (`tsql.py`) and anything else as PostgreSQL; `postgresql` keeps the feature 007
behaviour for a T-SQL script (SF-I015, every statement skipped); `sqlserver` always uses the SQL
Server rules.
"""

from dataclasses import dataclass, field
from typing import Any, Literal, get_args

from schema_engine.sqlimport import tsql
from schema_engine.sqlimport.build import build, summary
from schema_engine.sqlimport.dialect import (
    TSQL_MESSAGE,
    created_table_name,
    statement_head,
    tsql_line,
)
from schema_engine.sqlimport.ids import IdFactory
from schema_engine.sqlimport.inserts import Insert, RowCap
from schema_engine.sqlimport.lexer import tokenize
from schema_engine.sqlimport.limits import Deadline, ImportRefusedError, decode
from schema_engine.sqlimport.parser import parse
from schema_engine.sqlimport.report import Code, Report
from schema_engine.sqlimport.statements import split

Dialect = Literal["auto", "postgresql", "sqlserver"]
DIALECTS: tuple[str, ...] = get_args(Dialect)


@dataclass(frozen=True, slots=True)
class ImportResult:
    document: dict[str, Any]
    summary: dict[str, int]
    report: list[dict[str, object]]
    # The rules the script was read with: "postgresql" or "sqlserver".
    dialect: str = "postgresql"
    # Feature 014: the rows of the script's INSERT … VALUES statements, in script order.
    inserts: list[dict[str, Any]] = field(default_factory=list)


def _rows(parsed: list[Any], report: Report, fold: bool) -> tuple[list[Any], list[Insert]]:
    """Splits the INSERTs off the DDL and caps their rows at 1,000 per table name."""
    cap = RowCap(str.casefold if fold else (lambda name: name))
    inserts: list[Insert] = []
    ddl: list[Any] = []
    for statement in parsed:
        if isinstance(statement, Insert):
            cap.apply(statement)
            if statement.rows:
                inserts.append(statement)
        else:
            ddl.append(statement)
    cap.report(report)
    return ddl, inserts


def _summary(
    document: dict[str, Any], count: int, report: Report, inserts: list[Insert]
) -> dict[str, Any]:
    result = summary(document, count, report)
    result["rows"] = sum(len(i.rows) for i in inserts)
    return result


def import_sql(
    data: bytes,
    *,
    dialect: str = "auto",
    deadline: Deadline | None = None,
    ids: IdFactory | None = None,
) -> ImportResult:
    """Reads a script. Raises `ImportRefusedError` or `ImportTimeoutError`."""
    if dialect not in DIALECTS:
        raise ImportRefusedError(
            "UNKNOWN_DIALECT", "The dialect must be auto, postgresql or sqlserver."
        )
    deadline = deadline or Deadline()
    text = decode(data)
    report = Report()
    tsql_signal = False
    if dialect != "sqlserver":
        tokens = tokenize(text, deadline).tokens
        tsql_signal = tsql_line(tokens, text, deadline) is not None
    if dialect == "sqlserver" or (dialect == "auto" and tsql_signal):
        tokens = tokenize(text, deadline, brackets=True).tokens
        statements, count = tsql.split(tokens, text, deadline)
        parsed, inserts = _rows(tsql.parse(statements, text, report, deadline), report, True)
        document = build(parsed, report, ids or IdFactory(), fold=True)
        deadline.check()
        return ImportResult(
            document=document,
            summary=_summary(document, count, report, inserts),
            report=[item.as_json() for item in report.items()],
            dialect="sqlserver",
            inserts=[i.as_json() for i in inserts],
        )
    statements, count = split(tokens, deadline, text)
    if tsql_signal:
        # Another dialect: say so first (it is about the whole script, so line 1), and list every
        # statement as skipped, so nothing is silently lost.
        report.add(Code.OTHER_DIALECT, 1, TSQL_MESSAGE)
        for statement in statements:
            deadline.tick()
            head = statement_head(statement.tokens, text)
            report.add(
                Code.STATEMENT_SKIPPED,
                statement.line,
                f"`{head}` isn't imported: it is SQL Server syntax.",
                column=statement.column,
                element=created_table_name(statement.tokens, text),
            )
        parsed = []
    else:
        parsed = parse(statements, text, report, deadline)
    parsed, inserts = _rows(parsed, report, False)
    document = build(parsed, report, ids or IdFactory())
    deadline.check()
    return ImportResult(
        document=document,
        summary=_summary(document, count, report, inserts),
        report=[item.as_json() for item in report.items()],
        inserts=[i.as_json() for i in inserts],
    )
