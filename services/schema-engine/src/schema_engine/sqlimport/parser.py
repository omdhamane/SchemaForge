"""Recursive-descent parser for the supported subset (FR-012, FR-013, FR-030, FR-031, FR-034).

Each statement is parsed on its own into a small AST. What the model can't represent is reported
as it is met (SF-I001, SF-I002, SF-I010); a syntax error reports SF-I006 for that statement and
parsing goes on with the next one. Names are resolved to tables and columns later, by the builder.
"""

from dataclasses import dataclass, field
from typing import Literal

from schema_engine.sqlimport.inserts import Insert, InsertSkippedError, read_insert
from schema_engine.sqlimport.inserts import skipped as insert_skipped
from schema_engine.sqlimport.lexer import Kind, Token
from schema_engine.sqlimport.limits import MAX_DEPTH, Deadline
from schema_engine.sqlimport.report import Code, Report, sql_excerpt
from schema_engine.sqlimport.statements import Statement
from schema_engine.sqlimport.types import TypeSpec

Action = Literal["NO ACTION", "RESTRICT", "CASCADE", "SET NULL", "SET DEFAULT"]


@dataclass(slots=True)
class Ref:
    """A name in the script, with its position."""

    name: str
    token: Token


@dataclass(slots=True)
class Constraint:
    kind: Literal["pk", "unique", "fk"]
    token: Token
    name: str | None = None
    columns: list[Ref] = field(default_factory=list)
    ref_table: Ref | None = None
    ref_columns: list[Ref] | None = None
    on_delete: Action = "NO ACTION"
    on_update: Action = "NO ACTION"


@dataclass(slots=True)
class ColumnDef:
    name: Ref
    type: TypeSpec
    not_null: bool = False
    default: str | None = None
    default_token: Token | None = None
    # False when the default was written in a form the import can't translate (SQL Server).
    default_supported: bool = True
    identity: Literal["by default", "always"] | None = None
    identity_options: str | None = None
    constraints: list[Constraint] = field(default_factory=list)


@dataclass(slots=True)
class CreateTable:
    name: Ref
    columns: list[ColumnDef] = field(default_factory=list)
    constraints: list[Constraint] = field(default_factory=list)


@dataclass(slots=True)
class AlterTable:
    table: Ref
    constraints: list[Constraint] = field(default_factory=list)


@dataclass(slots=True)
class CreateIndex:
    token: Token
    name: str | None
    table: Ref
    unique: bool
    columns: list[Ref]


Parsed = CreateTable | AlterTable | CreateIndex | Insert


class ParseError(Exception):
    def __init__(self, message: str, token: Token | None) -> None:
        super().__init__(message)
        self.message = message
        self.token = token


class OtherSchemaError(Exception):
    def __init__(self, qualified: str) -> None:
        super().__init__(qualified)
        self.qualified = qualified


_COLUMN_KEYWORDS = frozenset(
    {
        "constraint", "not", "null", "default", "primary", "unique", "references", "check",
        "generated", "collate", "deferrable", "initially", "compression", "storage",
    }
)  # fmt: skip
_TABLE_CONSTRAINT_START = frozenset(
    {"constraint", "primary", "unique", "foreign", "check", "exclude", "like"}
)
_ACTIONS: dict[tuple[str, ...], Action] = {
    ("no", "action"): "NO ACTION",
    ("restrict",): "RESTRICT",
    ("cascade",): "CASCADE",
    ("set", "null"): "SET NULL",
    ("set", "default"): "SET DEFAULT",
}


class _Cursor:
    def __init__(self, statement: Statement, text: str, deadline: Deadline) -> None:
        self.tokens = statement.tokens
        self.text = text
        self.deadline = deadline
        self.i = 0

    @property
    def done(self) -> bool:
        return self.i >= len(self.tokens)

    def peek(self, offset: int = 0) -> Token | None:
        j = self.i + offset
        return self.tokens[j] if j < len(self.tokens) else None

    def last(self) -> Token:
        return self.tokens[min(self.i, len(self.tokens) - 1)]

    def next(self) -> Token:
        token = self.peek()
        if token is None:
            raise ParseError("The statement ends too early.", self.last())
        if token.kind is Kind.ERROR:
            raise ParseError(f"Can't read the text here: {token.value}.", token)
        self.i += 1
        self.deadline.tick()
        return token

    def at_word(self, *words: str) -> bool:
        token = self.peek()
        return token is not None and token.is_word(*words)

    def at_op(self, op: str) -> bool:
        token = self.peek()
        return token is not None and token.kind is Kind.OP and token.value == op

    def accept_word(self, *words: str) -> bool:
        """Accepts the words in sequence; consumes nothing unless all match."""
        for k, word in enumerate(words):
            token = self.peek(k)
            if token is None or not token.is_word(word):
                return False
        for _ in words:
            self.next()
        return True

    def expect_word(self, *words: str) -> None:
        if not self.accept_word(*words):
            raise ParseError(f"Expected {' '.join(w.upper() for w in words)}.", self.peek())

    def accept_op(self, op: str) -> bool:
        if self.at_op(op):
            self.next()
            return True
        return False

    def expect_op(self, op: str) -> Token:
        if not self.at_op(op):
            raise ParseError(f"Expected `{op}`.", self.peek() or self.last())
        return self.next()

    def name(self) -> Ref:
        token = self.next()
        if token.kind not in (Kind.WORD, Kind.QUOTED):
            raise ParseError("Expected a name.", token)
        if token.value == "":
            # PostgreSQL refuses a zero-length delimited identifier.
            raise ParseError("A quoted name can't be empty.", token)
        return Ref(token.value, token)

    def qualified_name(self) -> Ref:
        """`name`, `public.name`; another schema raises `OtherSchemaError`."""
        parts = [self.name()]
        while self.accept_op("."):
            parts.append(self.name())
        if len(parts) == 1:
            return parts[0]
        if len(parts) == 2 and parts[0].token.kind is Kind.WORD and parts[0].name == "public":
            return parts[1]
        raise OtherSchemaError(".".join(p.name for p in parts))

    def skip_group(self) -> int:
        """Skips a balanced `( … )` starting here; returns the end offset of `)`."""
        open_token = self.expect_op("(")
        depth = 1
        while depth:
            token = self.next()
            if token.kind is Kind.OP and token.value == "(":
                depth += 1
                if depth > MAX_DEPTH:
                    raise ParseError("Parentheses are nested too deeply.", token)
            elif token.kind is Kind.OP and token.value == ")":
                depth -= 1
        del open_token
        return self.tokens[self.i - 1].end

    def source(self, start: Token, end_offset: int) -> str:
        return self.text[start.start : end_offset]


class _Parser:
    def __init__(self, text: str, report: Report, deadline: Deadline) -> None:
        self.text = text
        self.report = report
        self.deadline = deadline

    # ---- helpers -------------------------------------------------------------------------

    def clause(self, token: Token, what: str, element: str | None) -> None:
        self.report.add(
            Code.CLAUSE_SKIPPED,
            token.line,
            f"{what} isn't imported.",
            column=token.column,
            element=element,
        )

    def skip_to_element_end(self, c: _Cursor) -> int:
        """Skips to the next top-level `,` or `)` of an element list; returns the end offset."""
        end = c.last().end
        while not c.done and not c.at_op(",") and not c.at_op(")"):
            end = c.skip_group() if c.at_op("(") else c.next().end
        return end

    def column_list(self, c: _Cursor) -> list[Ref]:
        c.expect_op("(")
        columns = [c.name()]
        while c.accept_op(","):
            columns.append(c.name())
        c.expect_op(")")
        return columns

    def actions(self, c: _Cursor, constraint: Constraint, element: str) -> None:
        while True:
            if c.accept_word("on", "delete"):
                constraint.on_delete = self.action(c, element)
            elif c.accept_word("on", "update"):
                constraint.on_update = self.action(c, element)
            elif c.at_word("match"):
                start = c.next()
                c.next()
                if c.tokens[c.i - 1].value != "simple":
                    self.clause(start, f"`{c.source(start, c.tokens[c.i - 1].end)}`", element)
            elif c.at_word("deferrable", "initially") or (
                c.at_word("not") and (nxt := c.peek(1)) is not None and nxt.is_word("deferrable")
            ):
                first = c.peek()
                assert first is not None
                end = first.end
                while c.at_word("deferrable", "initially", "not", "deferred", "immediate"):
                    end = c.next().end
                self.clause(first, f"`{c.source(first, end).upper()}`", element)
            elif c.at_word("not") and (nxt := c.peek(1)) is not None and nxt.is_word("valid"):
                start = c.next()
                c.next()
                self.clause(start, "`NOT VALID`", element)
            else:
                return

    def action(self, c: _Cursor, element: str) -> Action:
        for words, action in _ACTIONS.items():
            if c.accept_word(*words):
                if action in ("SET NULL", "SET DEFAULT") and c.at_op("("):
                    start = c.peek()
                    assert start is not None
                    end = c.skip_group()
                    self.clause(start, f"The column list `{c.source(start, end)}`", element)
                return action
        raise ParseError("Expected a referential action.", c.peek())

    def references(self, c: _Cursor, constraint: Constraint, element: str) -> None:
        constraint.ref_table = c.qualified_name()
        if c.at_op("("):
            constraint.ref_columns = self.column_list(c)
        self.actions(c, constraint, element)

    # ---- CREATE TABLE ------------------------------------------------------------------------

    def type_spec(self, c: _Cursor) -> TypeSpec:
        first = c.peek()
        if first is None or first.kind not in (Kind.WORD, Kind.QUOTED):
            raise ParseError("Expected a column type.", first or c.last())
        words: list[str] = []
        args: list[str] = []
        array = False
        end = first.end
        # Qualified type names (`pg_catalog.int4`, `public.mood`) keep their last part.
        while True:
            token = c.peek()
            if token is None or token.kind not in (Kind.WORD, Kind.QUOTED):
                break
            if token.kind is Kind.WORD and token.value in _COLUMN_KEYWORDS and words:
                break
            words.append(token.value if token.kind is Kind.WORD else f'"{token.value}"')
            end = c.next().end
            if c.at_op("."):
                c.next()
                words = []
            elif c.at_op("("):
                c.next()
                while not c.at_op(")"):
                    arg = c.next()
                    if arg.kind is Kind.OP and arg.value == ",":
                        continue
                    args.append(arg.value)
                end = c.expect_op(")").end
        while c.at_op("["):
            c.next()
            while not c.at_op("]"):
                c.next()
            end = c.expect_op("]").end
            array = True
        if c.at_word("array"):
            end = c.next().end
            array = True
        return TypeSpec(tuple(words), tuple(args), array, c.source(first, end))

    def column(self, c: _Cursor, table: str) -> ColumnDef:
        name = c.name()
        column = ColumnDef(name=name, type=self.type_spec(c))
        element = f"column {table}.{name.name}"
        pending_name: str | None = None
        while not c.done and not c.at_op(",") and not c.at_op(")"):
            token = c.peek()
            assert token is not None
            if c.accept_word("constraint"):
                pending_name = c.name().name
                continue
            if c.accept_word("not", "null"):
                column.not_null = True
            elif c.accept_word("null"):
                column.not_null = False
            elif c.accept_word("default"):
                start = c.peek()
                if start is None:
                    raise ParseError("Expected a default value.", c.last())
                end = start.end
                depth = 0
                while not c.done:
                    t = c.peek()
                    assert t is not None
                    if depth == 0 and (
                        (t.kind is Kind.OP and t.value in (",", ")"))
                        or (t.kind is Kind.WORD and t.value in _COLUMN_KEYWORDS and t is not start)
                    ):
                        break
                    if t.kind is Kind.OP and t.value == "(":
                        depth += 1
                    elif t.kind is Kind.OP and t.value == ")":
                        depth -= 1
                    end = c.next().end
                column.default = c.source(start, end)
                column.default_token = start
            elif c.accept_word("primary", "key"):
                column.constraints.append(
                    Constraint("pk", token, pending_name, [Ref(name.name, name.token)])
                )
                self.index_parameters(c, element)
            elif c.accept_word("unique"):
                self.nulls_distinct(c, element)
                column.constraints.append(
                    Constraint("unique", token, pending_name, [Ref(name.name, name.token)])
                )
                self.index_parameters(c, element)
            elif c.accept_word("references"):
                fk = Constraint("fk", token, pending_name, [Ref(name.name, name.token)])
                self.references(c, fk, element)
                column.constraints.append(fk)
            elif c.accept_word("generated"):
                if c.accept_word("always", "as", "identity"):
                    column.identity = "always"
                elif c.accept_word("by", "default", "as", "identity"):
                    column.identity = "by default"
                elif c.accept_word("always", "as"):
                    end = c.skip_group()
                    while c.at_word("stored", "virtual"):
                        end = c.next().end
                    self.clause(token, f"`{sql_excerpt(c.source(token, end))}`", element)
                    pending_name = None
                    continue
                else:
                    raise ParseError("Expected AS IDENTITY after GENERATED.", c.peek())
                if c.at_op("("):
                    start = c.peek()
                    assert start is not None
                    end = c.skip_group()
                    column.identity_options = sql_excerpt(c.source(start, end))
            elif c.at_word("check"):
                c.next()
                end = c.skip_group()
                while c.accept_word("no", "inherit"):
                    end = c.tokens[c.i - 1].end
                self.clause(token, f"`{sql_excerpt(c.source(token, end))}`", element)
            elif c.at_word("collate", "compression", "storage"):
                c.next()
                end = c.next().end
                self.clause(token, f"`{sql_excerpt(c.source(token, end))}`", element)
            elif c.at_word("deferrable", "initially") or (
                c.at_word("not") and (n := c.peek(1)) is not None and n.is_word("deferrable")
            ):
                end = token.end
                while c.at_word("deferrable", "initially", "not", "deferred", "immediate"):
                    end = c.next().end
                self.clause(token, f"`{c.source(token, end).upper()}`", element)
            else:
                end = self.skip_to_element_end(c)
                self.clause(token, f"`{sql_excerpt(c.source(token, end))}`", element)
            pending_name = None
        return column

    def nulls_distinct(self, c: _Cursor, element: str) -> None:
        if c.at_word("nulls"):
            start = c.next()
            c.accept_word("not")
            end = c.next().end
            self.clause(start, f"`{c.source(start, end).upper()}`", element)

    def index_parameters(self, c: _Cursor, element: str) -> None:
        while True:
            start = c.peek()
            if start is None:
                return
            if c.accept_word("include") or (c.accept_word("with") and c.at_op("(")):
                end = c.skip_group()
            elif c.accept_word("using", "index", "tablespace"):
                end = c.next().end
            else:
                return
            self.clause(start, f"`{sql_excerpt(c.source(start, end))}`", element)

    def table_constraint(self, c: _Cursor, table: str) -> Constraint | None:
        start = c.peek()
        assert start is not None
        name: str | None = None
        if c.accept_word("constraint"):
            name = c.name().name
        token = c.peek() or start
        element = f"table {table}"
        if c.accept_word("primary", "key"):
            pk = Constraint("pk", start, name, self.column_list(c))
            self.index_parameters(c, element)
            self.actions(c, pk, element)
            return pk
        if c.accept_word("unique"):
            self.nulls_distinct(c, element)
            uq = Constraint("unique", start, name, self.column_list(c))
            self.index_parameters(c, element)
            self.actions(c, uq, element)
            return uq
        if c.accept_word("foreign", "key"):
            fk = Constraint("fk", start, name, self.column_list(c))
            c.expect_word("references")
            self.references(c, fk, element)
            return fk
        if c.at_word("check", "exclude", "like"):
            end = self.skip_to_element_end(c)
            self.clause(start, f"`{sql_excerpt(c.source(start, end))}`", element)
            return None
        raise ParseError("Expected a column or a table constraint.", token)

    def create_table(self, c: _Cursor, head: Token) -> CreateTable | None:
        modifiers: list[Token] = []
        while c.at_word("global", "local", "temp", "temporary", "unlogged"):
            modifiers.append(c.next())
        c.expect_word("table")
        c.accept_word("if", "not", "exists")
        name = c.qualified_name()
        if not c.at_op("("):
            # CREATE TABLE … AS, PARTITION OF, OF type: no column list to import.
            self.report.add(
                Code.STATEMENT_SKIPPED,
                head.line,
                f"`{sql_excerpt(c.source(head, c.tokens[-1].end))}` isn't imported "
                "(no column list).",
                column=head.column,
                element=f"table {name.name}",
            )
            return None
        element = f"table {name.name}"
        for modifier in modifiers:
            if not modifier.is_word("global", "local"):
                self.clause(modifier, f"`{modifier.value.upper()}`", element)
        table = CreateTable(name)
        c.expect_op("(")
        if not c.accept_op(")"):
            while True:
                token = c.peek()
                if token is None:
                    raise ParseError("Expected `)` after the column list.", c.last())
                if token.kind is Kind.WORD and token.value in _TABLE_CONSTRAINT_START:
                    constraint = self.table_constraint(c, name.name)
                    if constraint is not None:
                        table.constraints.append(constraint)
                else:
                    table.columns.append(self.column(c, name.name))
                if c.accept_op(")"):
                    break
                c.expect_op(",")
        if not c.done:
            rest = c.peek()
            assert rest is not None
            self.clause(rest, f"`{sql_excerpt(c.source(rest, c.tokens[-1].end))}`", element)
            c.i = len(c.tokens)
        return table

    # ---- ALTER TABLE ---------------------------------------------------------------------------

    def alter_table(self, c: _Cursor) -> AlterTable:
        c.expect_word("table")
        c.accept_word("if", "exists")
        c.accept_word("only")
        table = AlterTable(c.qualified_name())
        c.accept_op("*")
        element = f"table {table.table.name}"
        while True:
            start = c.peek()
            if start is None:
                raise ParseError("Expected an ALTER TABLE action.", c.last())
            if (
                start.is_word("add")
                and (nxt := c.peek(1)) is not None
                and nxt.is_word("constraint", "primary", "unique", "foreign", "check", "exclude")
            ):
                c.next()
                constraint = self.table_constraint(c, table.table.name)
                if constraint is not None:
                    table.constraints.append(constraint)
                self.actions(c, constraint or Constraint("pk", start), element)
            else:
                end = start.end
                depth = 0
                while not c.done and not (depth == 0 and c.at_op(",")):
                    t = c.next()
                    end = t.end
                    if t.kind is Kind.OP and t.value == "(":
                        depth += 1
                    elif t.kind is Kind.OP and t.value == ")":
                        depth -= 1
                self.clause(
                    start, f"The ALTER TABLE action `{sql_excerpt(c.source(start, end))}`", element
                )
            if not c.accept_op(","):
                break
        if not c.done:
            raise ParseError("Expected `,` or the end of the statement.", c.peek())
        return table

    # ---- CREATE INDEX --------------------------------------------------------------------------

    def create_index(self, c: _Cursor, head: Token, unique: bool) -> CreateIndex | None:
        c.expect_word("index")
        c.accept_word("concurrently")
        c.accept_word("if", "not", "exists")
        name: str | None = None
        if not c.at_word("on"):
            name = c.name().name
        c.expect_word("on")
        c.accept_word("only")
        table = c.qualified_name()
        element = f"index {name}" if name else f"index on {table.name}"
        create = True
        if c.accept_word("using"):
            method = c.next()
            if method.value != "btree":
                self.clause(method, f"The {method.value} index method", element)
                create = False
        c.expect_op("(")
        columns: list[Ref] = []
        while True:
            token = c.peek()
            if token is None:
                raise ParseError("Expected `)` after the index columns.", c.last())
            if token.kind in (Kind.WORD, Kind.QUOTED) and not (
                (nxt := c.peek(1)) is not None and nxt.kind is Kind.OP and nxt.value == "("
            ):
                columns.append(c.name())
                start = c.peek()
                end: int | None = None
                while not c.done and not c.at_op(",") and not c.at_op(")"):
                    end = c.next().end if not c.at_op("(") else c.skip_group()
                if start is not None and end is not None:
                    self.clause(start, f"`{sql_excerpt(c.source(start, end))}`", element)
            else:
                end_expr = self.skip_to_element_end(c)
                self.clause(
                    token, f"The expression `{sql_excerpt(c.source(token, end_expr))}`", element
                )
                create = False
            if c.accept_op(")"):
                break
            c.expect_op(",")
        while not c.done:
            start = c.peek()
            assert start is not None
            if c.accept_word("where"):
                end = c.tokens[-1].end
                c.i = len(c.tokens)
                self.clause(start, f"The condition `{sql_excerpt(c.source(start, end))}`", element)
                create = False
            elif c.accept_word("include") or (c.accept_word("with") and c.at_op("(")):
                end = c.skip_group()
                self.clause(start, f"`{sql_excerpt(c.source(start, end))}`", element)
            elif c.at_word("nulls"):
                self.nulls_distinct(c, element)
            elif c.accept_word("tablespace"):
                end = c.next().end
                self.clause(start, f"`{sql_excerpt(c.source(start, end))}`", element)
            else:
                raise ParseError("Unexpected text after the index columns.", start)
        if not create:
            return None
        return CreateIndex(head, name, table, unique, columns)

    # ---- statements ----------------------------------------------------------------------------

    def statement(self, statement: Statement) -> Parsed | None:
        c = _Cursor(statement, self.text, self.deadline)
        head = statement.tokens[0]
        # A statement that fails reports only its error, not the clauses read before it.
        mark = self.report.mark()
        try:
            if head.kind is Kind.ERROR:
                raise ParseError(f"Can't read the text here: {head.value}.", head)
            if c.accept_word("begin") or c.accept_word("start", "transaction"):
                return None
            if c.accept_word("commit") or c.accept_word("end"):
                return None
            if c.accept_word("set"):
                return None
            if c.accept_word("create"):
                if c.at_word("table", "global", "local", "temp", "temporary", "unlogged"):
                    parsed: Parsed | None = self.create_table(c, head)
                    if parsed is not None and not c.done:
                        raise ParseError("Unexpected text after the table.", c.peek())
                    return parsed
                if c.at_word("index"):
                    return self.create_index(c, head, unique=False)
                if c.at_word("unique") and (n := c.peek(1)) is not None and n.is_word("index"):
                    c.next()
                    return self.create_index(c, head, unique=True)
            elif c.accept_word("alter") and c.at_word("table"):
                return self.alter_table(c)
            elif c.accept_word("insert"):
                return read_insert(
                    c, head, c.qualified_name, c.name, tsql=False, parse_error=ParseError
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
                f"`{sql_excerpt(other.qualified)}` isn't in schema public; "
                "only public is imported.",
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
        # The leading keywords: `CREATE VIEW`, `CREATE OR REPLACE FUNCTION`, `COMMENT ON`, `INSERT`.
        words: list[str] = []
        for token in statement.tokens:
            if token.kind is not Kind.WORD or len(words) == 4:
                break
            words.append(token.value.upper())
            if words[0] not in ("CREATE", "ALTER", "DROP", "COMMENT"):
                break
            if len(words) == 2 and words != ["CREATE", "OR"]:
                break
        kind = " ".join(words) or "This statement"
        head = statement.tokens[0]
        self.report.add(
            Code.STATEMENT_SKIPPED,
            head.line,
            f"`{kind}` isn't imported.",
            column=head.column,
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
    return result
