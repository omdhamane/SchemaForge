"""SQL Server (T-SQL) scripts → the feature 007 AST (feature 012; spec FR-001 - FR-010).

The script is tokenized with bracket identifiers (`[Order Details]`), split into batches at `GO`
lines and into statements at `;` or where a new statement starts (T-SQL needs no `;`), and parsed
into the same `CreateTable` / `AlterTable` / `CreateIndex` nodes as PostgreSQL, with T-SQL types
and defaults translated to their PostgreSQL forms, so the shared builder makes the model. Never
executed (Constitution IV.3); bound by the import's deadline and statement cap.

Everything that isn't imported is reported with its line. Only keywords that don't change the
model are accepted without a report item: `CLUSTERED`, `NONCLUSTERED`, `ASC`, `WITH CHECK` before
`ADD`, `NULL` and the `dbo.` prefix (spec clarifications 2026-12-13).
"""

import re
from dataclasses import dataclass

from schema_engine.sqlimport.inserts import InsertSkippedError, read_insert
from schema_engine.sqlimport.inserts import skipped as insert_skipped
from schema_engine.sqlimport.lexer import Kind, Token
from schema_engine.sqlimport.limits import MAX_STATEMENTS, Deadline, ImportRefusedError
from schema_engine.sqlimport.parser import (
    _ACTIONS,
    Action,
    AlterTable,
    ColumnDef,
    Constraint,
    CreateIndex,
    CreateTable,
    OtherSchemaError,
    Parsed,
    ParseError,
    Ref,
    _Cursor,
)
from schema_engine.sqlimport.report import Code, Report, sql_excerpt
from schema_engine.sqlimport.statements import Statement
from schema_engine.sqlimport.types import TypeSpec

# ---- splitting -------------------------------------------------------------------------------

# After `GO` on its line: an optional count (`GO 5`) and an optional comment, then the line ends.
_GO_REST = re.compile(r"[ \t]*+(?:[0-9]++[ \t]*+)?(?:--[^\r\n]*+)?(?=[\r\n]|\Z)")
# A batch that starts with one of these is one statement up to its `GO` (its body may hold `;`).
_BODIES = frozenset({"procedure", "proc", "function", "trigger", "view"})
# Words that start a new statement at the top level of a batch (T-SQL doesn't need `;`).
_STARTS = frozenset(
    {
        "create", "use", "insert", "grant", "revoke", "deny", "exec", "execute", "print",
        "declare", "begin", "commit", "rollback", "set", "alter", "drop", "truncate",
    }
)  # fmt: skip
# `ALTER` / `DROP` / `TRUNCATE` start a statement only before one of these (not `ALTER COLUMN`,
# `DROP CONSTRAINT` inside `ALTER TABLE`).
_OBJECTS = frozenset(
    {
        "table", "view", "procedure", "proc", "function", "trigger", "index", "schema",
        "database", "user", "role", "login", "type", "sequence", "synonym",
    }
)  # fmt: skip


def is_go_line(token: Token, text: str) -> bool:
    """`GO` as the only thing on its line, optionally with a count or a comment after it."""
    if not token.is_word("go"):
        return False
    line_start = max(text.rfind("\n", 0, token.start), text.rfind("\r", 0, token.start)) + 1
    if text[line_start : token.start].strip(" \t"):
        return False
    return _GO_REST.match(text, token.end) is not None


def _is_body(tokens: list[Token]) -> bool:
    if not tokens or not tokens[0].is_word("create", "alter"):
        return False
    i = 3 if len(tokens) > 2 and tokens[1].is_word("or") and tokens[2].is_word("alter") else 1
    return i < len(tokens) and tokens[i].is_word(*_BODIES)


def _starts(tokens: list[Token], i: int, first: Token) -> bool:
    token = tokens[i]
    if token.kind is not Kind.WORD or token.value not in _STARTS:
        return False
    nxt = tokens[i + 1] if i + 1 < len(tokens) else None
    if token.value == "set":
        # Not `ON DELETE SET NULL`, not `UPDATE t SET …`.
        return not tokens[i - 1].is_word("delete", "update") and not first.is_word("update")
    if token.value in ("alter", "drop", "truncate"):
        return nxt is not None and nxt.is_word(*_OBJECTS)
    return True


def split(
    tokens: list[Token], text: str, deadline: Deadline | None = None
) -> tuple[list[Statement], int]:
    """Non-empty statements, and the number of statements including empty ones (FR-002)."""
    deadline = deadline or Deadline()
    batches: list[list[Token]] = [[]]
    skip_count_line = -1
    for token in tokens:
        deadline.tick()
        if token.line == skip_count_line and token.kind is Kind.NUMBER:
            continue  # the count of `GO 5`
        if token.value == "go" and is_go_line(token, text):
            batches.append([])
            skip_count_line = token.line
            continue
        batches[-1].append(token)

    statements: list[Statement] = []
    count = 0

    def add(current: list[Token]) -> None:
        nonlocal count
        count += 1
        if count > MAX_STATEMENTS:
            raise ImportRefusedError(
                "TOO_MANY_STATEMENTS", f"The script has more than {MAX_STATEMENTS:,} statements."
            )
        if current:
            statements.append(Statement(current))

    for batch in batches:
        if not batch:
            continue
        if _is_body(batch):
            add(batch)
            continue
        current: list[Token] = []
        depth = 0
        for i, token in enumerate(batch):
            deadline.tick()
            if token.kind is Kind.OP and token.value == ";" and depth == 0:
                add(current)
                current = []
                continue
            if token.kind is Kind.OP and token.value == "(":
                depth += 1
            elif token.kind is Kind.OP and token.value == ")":
                depth = max(depth - 1, 0)
            elif depth == 0 and current and _starts(batch, i, current[0]):
                add(current)
                current = []
            current.append(token)
        if current:
            add(current)
    return statements, count


# ---- types and defaults ----------------------------------------------------------------------

_SYNONYMS: dict[tuple[str, ...], str] = {
    ("national", "char", "varying"): "nvarchar",
    ("national", "character", "varying"): "nvarchar",
    ("national", "char"): "nchar",
    ("national", "character"): "nchar",
    ("char", "varying"): "varchar",
    ("character", "varying"): "varchar",
    ("character",): "char",
    ("double", "precision"): "float",
    ("integer",): "int",
    ("dec",): "decimal",
}
_TYPE_SECOND_WORDS = frozenset({"varying", "precision", "char", "character"})
_INTEGER_TYPES = frozenset({("smallint",), ("integer",), ("bigint",)})


def pg_type(
    words: tuple[str, ...], args: tuple[str, ...]
) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """A T-SQL type as the PostgreSQL type words and arguments `map_type` reads (FR-008).

    A type outside the list becomes a name `map_type` doesn't know, so it is imported as text
    with SF-I003 (the T-SQL `timestamp` is `rowversion`, not a date and time).
    """
    name = _SYNONYMS.get(words, words[0] if len(words) == 1 else "")
    maxed = args == ("max",)
    match name:
        case "nvarchar" | "varchar":
            return (("text",), ()) if maxed else (("varchar",), args or ("1",))
        case "nchar" | "char":
            return ("char",), args or ("1",)
        case "ntext" | "text":
            return ("text",), ()
        case "bit":
            return ("boolean",), ()
        case "tinyint" | "smallint":
            return ("smallint",), ()
        case "int":
            return ("integer",), ()
        case "bigint":
            return ("bigint",), ()
        case "decimal" | "numeric":
            return (name,), args or ("18", "0")
        case "money":
            return ("numeric",), ("19", "4")
        case "smallmoney":
            return ("numeric",), ("10", "4")
        case "datetime" | "datetime2" | "smalldatetime":
            return ("timestamp",), ()
        case "datetimeoffset":
            return ("timestamptz",), ()
        case "date":
            return ("date",), ()
        case "time":
            return ("time",), ()
        case "uniqueidentifier":
            return ("uuid",), ()
        case "varbinary" | "binary" | "image":
            return ("bytea",), ()
        case "float":
            return ("float",), args
        case "real":
            return ("real",), ()
        case _:
            return (f"sql server {' '.join(words)}",), args


def _wraps(tokens: list[Token]) -> bool:
    """True when the first token is a `(` closed by the last token."""
    if len(tokens) < 2 or not (_op(tokens[0], "(") and _op(tokens[-1], ")")):
        return False
    depth = 0
    for i, token in enumerate(tokens):
        if _op(token, "("):
            depth += 1
        elif _op(token, ")"):
            depth -= 1
            if depth == 0:
                return i == len(tokens) - 1
    return False


def _op(token: Token, value: str) -> bool:
    return token.kind is Kind.OP and token.value == value


def _quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def translate_default(tokens: list[Token], boolean: bool) -> str | None:
    """A T-SQL default in the model's default grammar, or None when it has no equivalent (FR-009).

    `getdate()` / `sysdatetime()` / `current_timestamp` → `now()`; `newid()` →
    `gen_random_uuid()`; a number or string in any number of parentheses → itself (`N'x'` → `'x'`);
    `0` / `1` on a `bit` column → `false` / `true`; `NULL` → `NULL`.
    """
    while _wraps(tokens):
        tokens = tokens[1:-1]
    value: str | None = None
    if len(tokens) == 1:
        token = tokens[0]
        if token.kind is Kind.NUMBER:
            value = token.value
        elif token.kind is Kind.STRING:
            return _quote(token.value)
        elif token.is_word("current_timestamp"):
            return "now()"
        elif token.is_word("null"):
            return "NULL"
    elif len(tokens) == 2:
        sign, number = tokens
        if _op(sign, "-") and number.kind is Kind.NUMBER:
            value = "-" + number.value
        elif sign.is_word("n") and number.kind is Kind.STRING and sign.end == number.start:
            return _quote(number.value)
    elif len(tokens) == 3 and _op(tokens[1], "(") and _op(tokens[2], ")"):
        if tokens[0].is_word("getdate", "sysdatetime"):
            return "now()"
        if tokens[0].is_word("newid"):
            return "gen_random_uuid()"
    if value is None:
        return None
    if boolean:
        return {"0": "false", "1": "true"}.get(value)
    return value


# ---- parsing ---------------------------------------------------------------------------------

_TABLE_ELEMENT_START = frozenset(
    {"constraint", "primary", "unique", "foreign", "check", "index", "period"}
)
_ALTER_ADD_START = frozenset({"constraint", "primary", "unique", "foreign", "check", "default"})
# Words that end a default value written without parentheses.
_AFTER_DEFAULT = frozenset(
    {
        "not", "null", "constraint", "primary", "unique", "references", "foreign", "check",
        "identity", "collate", "for", "with", "rowguidcol", "sparse", "filestream", "persisted",
    }
)  # fmt: skip
_SINGLE_WORD_CLAUSES = frozenset({"rowguidcol", "sparse", "filestream", "persisted"})


@dataclass(slots=True)
class _DefaultFor:
    """`ALTER TABLE t ADD [CONSTRAINT n] DEFAULT expr FOR column`, applied after parsing."""

    table: Ref
    column: Ref
    tokens: list[Token]


class _Parser:
    def __init__(self, text: str, report: Report, deadline: Deadline) -> None:
        self.text = text
        self.report = report
        self.deadline = deadline
        self.defaults: list[_DefaultFor] = []

    # ---- helpers -------------------------------------------------------------------------

    def clause(self, token: Token, what: str, element: str | None) -> None:
        self.report.add(
            Code.CLAUSE_SKIPPED,
            token.line,
            f"{what} isn't imported.",
            column=token.column,
            element=element,
        )

    def excerpt(self, c: _Cursor, start: Token, end: int) -> str:
        return f"`{sql_excerpt(c.source(start, end))}`"

    def name(self, c: _Cursor) -> Ref:
        """A name as written: `[Order Details]`, `"x"`, or an unquoted word in its own case."""
        token = c.next()
        if token.kind is Kind.QUOTED:
            if token.value == "":
                raise ParseError("A name can't be empty.", token)
            return Ref(token.value, token)
        if token.kind is Kind.WORD:
            return Ref(self.text[token.start : token.end], token)
        raise ParseError("Expected a name.", token)

    def qualified(self, c: _Cursor) -> Ref:
        """`name`, `dbo.name`; another schema or a database prefix raises `OtherSchemaError`."""
        parts = [self.name(c)]
        while c.accept_op("."):
            parts.append(self.name(c))
        if len(parts) == 1:
            return parts[0]
        if len(parts) == 2 and parts[0].name.casefold() == "dbo":
            return parts[1]
        raise OtherSchemaError(".".join(p.name for p in parts))

    def skip_to_element_end(self, c: _Cursor) -> int:
        end = c.last().end
        while not c.done and not c.at_op(",") and not c.at_op(")"):
            end = c.skip_group() if c.at_op("(") else c.next().end
        return end

    def clustered(self, c: _Cursor) -> None:
        if not c.accept_word("clustered"):
            c.accept_word("nonclustered")

    def column_list(self, c: _Cursor, element: str) -> list[Ref]:
        """`([a] ASC, [b] DESC)`: `ASC` is the default; `DESC` is reported."""
        c.expect_op("(")
        columns: list[Ref] = []
        while True:
            columns.append(self.name(c))
            if c.at_word("asc"):
                c.next()
            elif c.at_word("desc"):
                self.clause(c.next(), "`DESC`", element)
            if c.accept_op(")"):
                return columns
            c.expect_op(",")

    def index_options(self, c: _Cursor, element: str) -> None:
        """`WITH (…)`, `WITH FILLFACTOR = n`, `ON [filegroup]`: each one reported."""
        while True:
            start = c.peek()
            if start is None:
                return
            if c.accept_word("with"):
                if c.at_op("("):
                    end = c.skip_group()
                else:
                    end = start.end
                    while not (c.done or c.at_op(",") or c.at_op(")") or c.at_word("on")):
                        end = c.next().end
            elif start.is_word("on") and not ((n := c.peek(1)) and n.is_word("delete", "update")):
                c.next()
                end = c.next().end
                if c.at_op("("):
                    end = c.skip_group()
            else:
                return
            self.clause(start, self.excerpt(c, start, end), element)

    def action(self, c: _Cursor) -> Action:
        for words, action in _ACTIONS.items():
            if c.accept_word(*words):
                return action
        raise ParseError("Expected a referential action.", c.peek())

    def references(self, c: _Cursor, fk: Constraint, element: str) -> None:
        fk.ref_table = self.qualified(c)
        if c.at_op("("):
            fk.ref_columns = self.column_list(c, element)
        while True:
            if c.accept_word("on", "delete"):
                fk.on_delete = self.action(c)
            elif c.accept_word("on", "update"):
                fk.on_update = self.action(c)
            elif c.at_word("not") and (n := c.peek(1)) is not None and n.is_word("for"):
                start = c.next()
                c.expect_word("for", "replication")
                self.clause(start, "`NOT FOR REPLICATION`", element)
            else:
                return

    def default_tokens(self, c: _Cursor) -> list[Token]:
        start = c.i
        if c.at_op("("):
            c.skip_group()
        else:
            while not c.done and not c.at_op(",") and not c.at_op(")"):
                token = c.peek()
                assert token is not None
                if c.i > start and token.kind is Kind.WORD and token.value in _AFTER_DEFAULT:
                    break
                if c.at_op("("):
                    c.skip_group()
                else:
                    c.next()
        if c.i == start:
            raise ParseError("Expected a default value.", c.peek() or c.last())
        return c.tokens[start : c.i]

    def set_default(self, column: ColumnDef, tokens: list[Token]) -> None:
        translated = translate_default(tokens, column.type.words == ("boolean",))
        column.default_token = tokens[0]
        if translated is None:
            column.default = self.text[tokens[0].start : tokens[-1].end]
            column.default_supported = False
        else:
            column.default = translated
            column.default_supported = True

    # ---- CREATE TABLE ------------------------------------------------------------------------

    def type_spec(self, c: _Cursor) -> TypeSpec:
        first = c.peek()
        if first is None or first.kind not in (Kind.WORD, Kind.QUOTED):
            raise ParseError("Expected a column type.", first or c.last())
        words = [c.next().value.casefold()]
        end = first.end
        if c.accept_op("."):  # `[sys].[int]`, `dbo.MyType`: the last part
            token = c.next()
            words = [token.value.casefold()]
            end = token.end
        while (t := c.peek()) is not None and t.kind is Kind.WORD and t.value in _TYPE_SECOND_WORDS:
            words.append(t.value)
            end = c.next().end
        args: list[str] = []
        if c.at_op("("):
            c.next()
            while not c.at_op(")"):
                arg = c.next()
                if not _op(arg, ","):
                    args.append(arg.value.casefold())
            end = c.expect_op(")").end
        pg_words, pg_args = pg_type(tuple(words), tuple(args))
        return TypeSpec(pg_words, pg_args, False, c.source(first, end))

    def column(self, c: _Cursor, table: str) -> ColumnDef | None:
        name = self.name(c)
        element = f"column {table}.{name.name}"
        if c.at_word("as"):
            end = self.skip_to_element_end(c)
            self.clause(
                name.token, f"The computed column {self.excerpt(c, name.token, end)}", element
            )
            return None
        column = ColumnDef(name=name, type=self.type_spec(c))
        pending_name: str | None = None
        while not c.done and not c.at_op(",") and not c.at_op(")"):
            token = c.peek()
            assert token is not None
            if c.accept_word("constraint"):
                pending_name = self.name(c).name
                continue
            if c.accept_word("not", "null"):
                column.not_null = True
            elif c.accept_word("null"):
                column.not_null = False
            elif c.accept_word("default"):
                self.set_default(column, self.default_tokens(c))
            elif c.accept_word("identity"):
                column.identity = "by default"
                opening = c.peek()
                if opening is not None and _op(opening, "("):
                    written = c.source(opening, c.skip_group())
                    # Seed and increment other than (1, 1) aren't kept (SF-I014).
                    if "".join(written.split()) != "(1,1)":
                        column.identity_options = sql_excerpt(written)
            elif c.accept_word("primary", "key"):
                self.clustered(c)
                column.constraints.append(Constraint("pk", token, pending_name, [name]))
                self.index_options(c, element)
            elif c.accept_word("unique"):
                self.clustered(c)
                column.constraints.append(Constraint("unique", token, pending_name, [name]))
                self.index_options(c, element)
            elif c.accept_word("references") or c.accept_word("foreign", "key", "references"):
                fk = Constraint("fk", token, pending_name, [name])
                self.references(c, fk, element)
                column.constraints.append(fk)
            elif c.accept_word("check"):
                c.accept_word("not", "for", "replication")
                end = c.skip_group()
                self.clause(token, self.excerpt(c, token, end), element)
            elif c.accept_word("collate"):
                end = c.next().end
                self.clause(token, self.excerpt(c, token, end), element)
            elif c.at_word(*_SINGLE_WORD_CLAUSES):
                self.clause(c.next(), f"`{token.value.upper()}`", element)
            elif c.accept_word("not", "for", "replication"):
                self.clause(token, "`NOT FOR REPLICATION`", element)
            else:
                end = self.skip_to_element_end(c)
                self.clause(token, self.excerpt(c, token, end), element)
            pending_name = None
        if column.identity is not None and column.type.words not in _INTEGER_TYPES:
            self.report.add(
                Code.IDENTITY_OPTIONS_DROPPED,
                name.token.line,
                f"Column {table}.{name.name}: IDENTITY on `{sql_excerpt(column.type.raw)}` isn't "
                "kept; only integer columns are identity columns.",
                column=name.token.column,
                element=element,
            )
            column.identity = None
            column.identity_options = None
        return column

    def table_constraint(self, c: _Cursor, table: Ref, alter: bool) -> Constraint | None:
        start = c.peek()
        assert start is not None
        name: str | None = None
        if c.accept_word("constraint"):
            name = self.name(c).name
        element = f"table {table.name}"
        if c.accept_word("primary", "key"):
            self.clustered(c)
            pk = Constraint("pk", start, name, self.column_list(c, element))
            self.index_options(c, element)
            return pk
        if c.accept_word("unique"):
            self.clustered(c)
            uq = Constraint("unique", start, name, self.column_list(c, element))
            self.index_options(c, element)
            return uq
        if c.accept_word("foreign", "key"):
            fk = Constraint("fk", start, name, self.column_list(c, element))
            c.expect_word("references")
            self.references(c, fk, element)
            return fk
        if alter and c.accept_word("default"):
            tokens = self.default_tokens(c)
            c.expect_word("for")
            self.defaults.append(_DefaultFor(table, self.name(c), tokens))
            return None
        if c.at_word("check", "index", "period"):
            end = self.skip_to_element_end(c)
            self.clause(start, self.excerpt(c, start, end), element)
            return None
        raise ParseError("Expected a column or a table constraint.", c.peek() or start)

    def table_options(self, c: _Cursor, element: str) -> None:
        """`ON [PRIMARY]`, `TEXTIMAGE_ON [PRIMARY]`, `WITH (…)` after the column list: reported."""
        while not c.done:
            start = c.peek()
            assert start is not None
            if (
                c.accept_word("on")
                or c.accept_word("textimage_on")
                or c.accept_word("filestream_on")
            ):
                end = c.next().end
                if c.at_op("("):
                    end = c.skip_group()
            elif c.accept_word("with") and c.at_op("("):
                end = c.skip_group()
            else:
                end = c.tokens[-1].end
                c.i = len(c.tokens)
            self.clause(start, self.excerpt(c, start, end), element)

    def create_table(self, c: _Cursor) -> CreateTable:
        c.expect_word("table")
        name = self.qualified(c)
        table = CreateTable(name)
        c.expect_op("(")
        while True:
            token = c.peek()
            if token is None:
                raise ParseError("Expected `)` after the column list.", c.last())
            if token.kind is Kind.WORD and token.value in _TABLE_ELEMENT_START:
                constraint = self.table_constraint(c, name, alter=False)
                if constraint is not None:
                    table.constraints.append(constraint)
            else:
                column = self.column(c, name.name)
                if column is not None:
                    table.columns.append(column)
            if c.accept_op(")"):
                break
            c.expect_op(",")
        self.table_options(c, f"table {name.name}")
        return table

    # ---- ALTER TABLE ---------------------------------------------------------------------------

    def alter_table(self, c: _Cursor, statement: Statement) -> AlterTable | None:
        c.expect_word("table")
        table = AlterTable(self.qualified(c))
        element = f"table {table.table.name}"
        mark = self.report.mark()
        if c.at_word("with"):
            with_token = c.next()
            if c.accept_word("nocheck"):
                self.clause(with_token, "`WITH NOCHECK`", element)
            else:
                c.expect_word("check")
        if not c.accept_word("add"):
            # `CHECK CONSTRAINT`, `NOCHECK CONSTRAINT`, `ALTER COLUMN`, `DROP`, `SET (…)`, …
            self.report.rollback(mark)
            self.skipped(statement)
            return None
        while True:
            start = c.peek()
            if start is None:
                raise ParseError("Expected what to add.", c.last())
            if start.kind is Kind.WORD and start.value in _ALTER_ADD_START:
                constraint = self.table_constraint(c, table.table, alter=True)
                if constraint is not None:
                    table.constraints.append(constraint)
            else:
                end = self.skip_to_element_end(c)
                self.clause(
                    start,
                    f"The ALTER TABLE action `ADD {sql_excerpt(c.source(start, end))}`",
                    element,
                )
            if not c.accept_op(","):
                break
        if not c.done:
            raise ParseError("Expected `,` or the end of the statement.", c.peek())
        return table

    # ---- CREATE INDEX --------------------------------------------------------------------------

    def create_index(self, c: _Cursor, head: Token, unique: bool) -> CreateIndex | None:
        self.clustered(c)
        c.expect_word("index")
        name = self.name(c).name
        c.expect_word("on")
        table = self.qualified(c)
        element = f"index {name}"
        columns = self.column_list(c, element)
        create = True
        while not c.done:
            start = c.peek()
            assert start is not None
            if c.accept_word("include"):
                end = c.skip_group()
                self.clause(start, self.excerpt(c, start, end), element)
            elif c.accept_word("where"):
                end = start.end
                while not (c.done or c.at_word("with") or c.at_word("on")):
                    end = c.skip_group() if c.at_op("(") else c.next().end
                self.clause(start, f"The condition {self.excerpt(c, start, end)}", element)
                create = False
            elif c.at_word("with", "on"):
                self.index_options(c, element)
            else:
                raise ParseError("Unexpected text after the index columns.", start)
        return CreateIndex(head, name, table, unique, columns) if create else None

    # ---- statements ----------------------------------------------------------------------------

    def statement(self, statement: Statement) -> Parsed | None:
        c = _Cursor(statement, self.text, self.deadline)
        head = statement.tokens[0]
        mark = self.report.mark()
        try:
            if head.kind is Kind.ERROR:
                raise ParseError(f"Can't read the text here: {head.value}.", head)
            if c.accept_word("create"):
                if c.at_word("table"):
                    return self.create_table(c)
                unique = c.accept_word("unique")
                nxt = c.peek(1)
                if c.at_word("index") or (
                    c.at_word("clustered", "nonclustered")
                    and nxt is not None
                    and nxt.is_word("index")
                ):
                    return self.create_index(c, head, unique)
            elif c.accept_word("alter") and c.at_word("table"):
                return self.alter_table(c, statement)
            elif c.accept_word("insert"):
                return read_insert(
                    c,
                    head,
                    lambda: self.qualified(c),
                    lambda: self.name(c),
                    tsql=True,
                    parse_error=ParseError,
                )
            self.skipped(statement)
            return None
        except InsertSkippedError as skip:
            self.report.rollback(mark)
            insert_skipped(self.report, head, skip.table, skip.reason)
            return None
        except OtherSchemaError as other:
            self.report.rollback(mark)
            self.report.add(
                Code.OTHER_SCHEMA,
                head.line,
                f"`{sql_excerpt(other.qualified)}` isn't in schema dbo; only dbo is imported.",
                column=head.column,
            )
            return None
        except ParseError as error:
            self.report.rollback(mark)
            token = error.token or head
            self.report.add(
                Code.SYNTAX_ERROR,
                token.line,
                f"{error.message} The statement starting on line {head.line} isn't imported.",
                column=token.column,
            )
            return None

    def skipped(self, statement: Statement) -> None:
        """`USE [IMS]`, `SET ANSI_NULLS ON`, `CREATE PROCEDURE [dbo].[GetOrders]`, …"""
        tokens = statement.tokens
        end = tokens[0]
        for i, token in enumerate(tokens[:8]):
            if token.kind is Kind.OP and token.value != ".":
                break
            if i >= 2 and (
                token.is_word("as", "begin", "with")
                or (token.is_word("on") and tokens[0].is_word("create", "alter"))
            ):
                break
            end = token
        head = tokens[0]
        self.report.add(
            Code.STATEMENT_SKIPPED,
            head.line,
            f"`{sql_excerpt(self.text[head.start : end.end])}` isn't imported.",
            column=head.column,
        )

    def apply_defaults(self, parsed: list[Parsed]) -> None:
        """Sets each `ADD … DEFAULT … FOR column` on its column (the first table of that name)."""
        tables: dict[str, CreateTable] = {}
        for statement in parsed:
            if isinstance(statement, CreateTable):
                tables.setdefault(statement.name.name.casefold(), statement)
        for default in self.defaults:
            table = tables.get(default.table.name.casefold())
            where = f"{default.table.name}.{default.column.name}"
            if table is None:
                self.missing(
                    default.table,
                    f"The default for {where} refers to table {default.table.name}, which isn't "
                    "in the script; it isn't imported.",
                    f"column {where}",
                )
                continue
            key = default.column.name.casefold()
            column = next((col for col in table.columns if col.name.name.casefold() == key), None)
            if column is None:
                self.missing(
                    default.column,
                    f"The default for {where} refers to column {default.column.name}, which table "
                    f"{table.name.name} doesn't have; it isn't imported.",
                    f"column {where}",
                )
                continue
            self.set_default(column, default.tokens)

    def missing(self, ref: Ref, message: str, element: str) -> None:
        self.report.add(
            Code.MISSING_REFERENCE,
            ref.token.line,
            message,
            column=ref.token.column,
            element=element,
        )


def parse(
    statements: list[Statement], text: str, report: Report, deadline: Deadline | None = None
) -> list[Parsed]:
    parser = _Parser(text, report, deadline or Deadline())
    result: list[Parsed] = []
    for statement in statements:
        parsed = parser.statement(statement)
        if parsed is not None:
            result.append(parsed)
    parser.apply_defaults(result)
    return result
