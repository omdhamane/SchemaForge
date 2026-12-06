"""SQL import: PostgreSQL DDL text → canonical model and report (feature 007).

Never executes SQL and never connects to a database (Constitution IV.3): the script is decoded,
tokenized, split and parsed as text within the limits of `limits.py`.
"""

from dataclasses import dataclass
from typing import Any

from schema_engine.sqlimport.build import build, summary
from schema_engine.sqlimport.dialect import (
    TSQL_MESSAGE,
    created_table_name,
    statement_head,
    tsql_line,
)
from schema_engine.sqlimport.ids import IdFactory
from schema_engine.sqlimport.lexer import tokenize
from schema_engine.sqlimport.limits import Deadline, decode
from schema_engine.sqlimport.parser import parse
from schema_engine.sqlimport.report import Code, Report
from schema_engine.sqlimport.statements import split


@dataclass(frozen=True, slots=True)
class ImportResult:
    document: dict[str, Any]
    summary: dict[str, int]
    report: list[dict[str, object]]


def import_sql(
    data: bytes, *, deadline: Deadline | None = None, ids: IdFactory | None = None
) -> ImportResult:
    """Reads a PostgreSQL script. Raises `ImportRefusedError` or `ImportTimeoutError`."""
    deadline = deadline or Deadline()
    text = decode(data)
    report = Report()
    tokens = tokenize(text, deadline).tokens
    statements, count = split(tokens, deadline, text)
    if tsql_line(tokens, text, deadline) is not None:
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
    document = build(parsed, report, ids or IdFactory())
    deadline.check()
    return ImportResult(
        document=document,
        summary=summary(document, count, report),
        report=[item.as_json() for item in report.items()],
    )
