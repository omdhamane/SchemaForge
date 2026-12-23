"""`INSERT … VALUES` statements read as table rows (feature 014; FR-001 - FR-012).

Only literal values are read: numbers, strings (`''` escapes; `E'…'` and dollar quotes in
PostgreSQL, `N'…'` in SQL Server), `true`/`false`, `NULL` and `DEFAULT`. Nothing is evaluated or
executed (Constitution IV.3). A statement this module can't read as rows (`INSERT … SELECT`,
`DEFAULT VALUES`, `ON CONFLICT`, `RETURNING`, `OUTPUT`, an expression or function call among the
values) is reported as skipped with its line, never silently dropped.

The engine doesn't match rows to tables: the editor does, against the imported model or the open
schema, and runs the data checks there. The engine caps rows at 1,000 per table name (the data
editor's limit) and reports the rest.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from schema_engine.sqlimport.lexer import Kind, Token
from schema_engine.sqlimport.report import Code, Report

MAX_ROWS_PER_TABLE = 1000


class Default:
    """`DEFAULT` in a VALUES list: the database's default applies (the cell is left not set)."""

    def __repr__(self) -> str:
        return "DEFAULT"


DEFAULT = Default()
Value = str | None | Default


@dataclass(slots=True)
class InsertRow:
    line: int
    values: list[Value]


@dataclass(slots=True)
class Insert:
    table: str
    line: int
    column: int
    columns: list[str] | None
    rows: list[InsertRow] = field(default_factory=list)

    def as_json(self) -> dict[str, Any]:
        return {
            "table": self.table,
            "line": self.line,
            "column": self.column,
            "columns": self.columns,
            "rows": [
                {
                    "line": row.line,
                    "values": [{"default": True} if v is DEFAULT else v for v in row.values],
                }
                for row in self.rows
            ],
        }


class InsertSkippedError(Exception):
    """The statement is valid SQL but not rows this import reads; `reason` says why."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason
        self.table: str | None = None


def read_insert(
    c: Any,
    head: Token,
    table_name: Callable[[], Any],
    column_name: Callable[[], Any],
    *,
    tsql: bool,
    parse_error: Callable[[str, Token | None], Exception],
) -> Insert:
    """Reads `[INTO] table [(columns)] VALUES (…), (…)` after `INSERT`.

    `table_name` and `column_name` read a (qualified) name with the dialect's rules and return a
    `Ref`. Raises `InsertSkippedError` for supported-but-unread forms and `parse_error(…)` for text
    that isn't an INSERT the parser understands.
    """
    c.accept_word("into")
    table = table_name()
    try:
        return _rest(c, head, table.name, column_name, tsql, parse_error)
    except InsertSkippedError as skip:
        skip.table = table.name
        raise


def _rest(
    c: Any,
    head: Token,
    table: str,
    column_name: Callable[[], Any],
    tsql: bool,
    parse_error: Callable[[str, Token | None], Exception],
) -> Insert:
    if not tsql and c.accept_word("as"):
        column_name()
    columns: list[str] | None = None
    if c.at_op("("):
        nxt = c.peek(1)
        if nxt is not None and nxt.is_word("select", "with", "values"):
            raise InsertSkippedError(
                "INSERT … SELECT isn't imported; only INSERT … VALUES rows are"
            )
        c.expect_op("(")
        columns = [column_name().name]
        while c.accept_op(","):
            columns.append(column_name().name)
        c.expect_op(")")
    if c.at_word("select", "with", "table") or c.at_word("exec", "execute"):
        raise InsertSkippedError("INSERT … SELECT isn't imported; only INSERT … VALUES rows are")
    if c.at_word("default"):
        raise InsertSkippedError("INSERT … DEFAULT VALUES isn't imported")
    if c.at_word("overriding"):
        raise InsertSkippedError("OVERRIDING … VALUE isn't imported")
    if c.at_word("output"):
        raise InsertSkippedError("OUTPUT isn't imported")
    if not c.accept_word("values"):
        raise parse_error("Expected VALUES.", c.peek() or c.last())
    insert = Insert(table, head.line, head.column, columns)
    while True:
        open_token = c.expect_op("(")
        values = [_value(c, tsql, parse_error)]
        while c.accept_op(","):
            values.append(_value(c, tsql, parse_error))
        c.expect_op(")")
        insert.rows.append(InsertRow(open_token.line, values))
        if not c.accept_op(","):
            break
    if c.at_word("on"):
        raise InsertSkippedError("ON CONFLICT isn't imported")
    if c.at_word("returning"):
        raise InsertSkippedError("RETURNING isn't imported")
    if not c.done:
        raise parse_error("Unexpected text after the VALUES list.", c.peek())
    return insert


def _value(c: Any, tsql: bool, parse_error: Callable[[str, Token | None], Exception]) -> Value:
    token = c.next()
    if token.kind is Kind.STRING:
        return _end_of_value(c, token.value, token, parse_error)
    if token.kind is Kind.NUMBER:
        return _end_of_value(c, token.value, token, parse_error)
    if token.kind is Kind.OP and token.value in ("-", "+"):
        number = c.peek()
        if number is not None and number.kind is Kind.NUMBER and number.start == token.end:
            c.next()
            sign = "-" if token.value == "-" else ""
            return _end_of_value(c, sign + number.value, number, parse_error)
    if token.kind is Kind.WORD:
        nxt = c.peek()
        if (
            tsql
            and token.value == "n"
            and nxt is not None
            and nxt.kind is Kind.STRING
            and nxt.start == token.end
        ):
            c.next()
            return _end_of_value(c, nxt.value, nxt, parse_error)
        if token.value in ("true", "false") and not tsql:
            return _end_of_value(c, token.value, token, parse_error)
        if token.value == "null":
            return _end_of_value(c, None, token, parse_error)
        if token.value == "default":
            return _end_of_value(c, DEFAULT, token, parse_error)
    raise InsertSkippedError(_expression(token))


def _end_of_value(
    c: Any, value: Value, token: Token, parse_error: Callable[[str, Token | None], Exception]
) -> Value:
    """A value ends at `,` or `)`; anything else (a cast, an operator, a call) is an expression."""
    if c.at_op(",") or c.at_op(")"):
        return value
    nxt = c.peek()
    if nxt is None:
        raise parse_error("The statement ends too early.", c.last())
    raise InsertSkippedError(_expression(token))


def _expression(token: Token) -> str:
    return (
        f"the value on line {token.line} is an expression or function call; only numbers, "
        "strings, true/false, NULL and DEFAULT are read"
    )


class RowCap:
    """Keeps at most 1,000 rows per table name across the script; reports the rest once."""

    def __init__(self, fold: Callable[[str], str]) -> None:
        self._fold = fold
        self._counts: dict[str, int] = {}
        self._dropped: dict[str, list[Any]] = {}

    def apply(self, insert: Insert) -> None:
        key = self._fold(insert.table)
        kept = self._counts.get(key, 0)
        room = max(0, MAX_ROWS_PER_TABLE - kept)
        if len(insert.rows) > room:
            extra = insert.rows[room:]
            entry = self._dropped.setdefault(key, [insert.table, extra[0].line, 0])
            entry[2] += len(extra)
            insert.rows = insert.rows[:room]
        self._counts[key] = kept + len(insert.rows)

    def report(self, report: Report) -> None:
        for table, line, count in self._dropped.values():
            rows = "1 more row isn't" if count == 1 else f"{count:,} more rows aren't"
            report.add(
                Code.ROW_LIMIT,
                line,
                f"Table {table} can hold at most {MAX_ROWS_PER_TABLE:,} rows; {rows} imported "
                f"(from line {line} on).",
                element=f"table {table}",
            )


def skipped(report: Report, head: Token, table: str | None, reason: str) -> None:
    report.add(
        Code.STATEMENT_SKIPPED,
        head.line,
        f"This INSERT isn't imported: {reason}.",
        column=head.column,
        element=f"table {table}" if table else None,
    )
