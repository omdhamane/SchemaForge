"""SQL import: PostgreSQL DDL text → canonical model and report (feature 007).

Never executes SQL and never connects to a database (Constitution IV.3): the script is decoded,
tokenized, split and parsed as text within the limits of `limits.py`.
"""

from dataclasses import dataclass
from typing import Any

from schema_engine.sqlimport.build import build, summary
from schema_engine.sqlimport.ids import IdFactory
from schema_engine.sqlimport.lexer import tokenize
from schema_engine.sqlimport.limits import Deadline, decode
from schema_engine.sqlimport.parser import parse
from schema_engine.sqlimport.report import Report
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
    statements, count = split(tokens, deadline)
    parsed = parse(statements, text, report, deadline)
    document = build(parsed, report, ids or IdFactory())
    deadline.check()
    return ImportResult(
        document=document,
        summary=summary(document, count, report),
        report=[item.as_json() for item in report.items()],
    )
