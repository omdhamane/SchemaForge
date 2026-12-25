"""analyze_select: the engine-side gate of the read-only SQL Worksheet (feature 018, ADR-0018).

Ported unchanged from spike S1 (specs/018-sql-worksheet/phase0-findings.md); only the parser
import changed, to SchemaForge's own libpg_query binding (ADR-0018 decision 10).

It allows one statement: a plain SELECT (or VALUES / TABLE), only the session's own tables and CTE
names, and only functions from an immutable/stable allowlist. Everything else is refused with a
reason and a position.

This is a user-experience and defence-in-depth layer. The database is the boundary: a read-only
role, a read-only cursor, a hardened template and the worker's watchdog.

Positions: libpg_query's JSON tree gives `location` as a 0-based UTF-8 *byte* offset, while the
binding's ParseError and scanner give 0-based *character* offsets. Both are converted here to the
editor's convention (line, column in UTF-16 code units, 1-based; feature 007 research R2 and
CodeMirror's document offsets).
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

from schema_engine.sqlparse import pg_query as parser

# Immutable or stable built-ins the worksheet allows (pg_proc.provolatile in 'i', 's'). Kept
# deliberately short; anything not here is refused, including volatile functions
# such as random(), nextval() and pg_sleep(), and every admin / file / lock / setting function.
ALLOWED_FUNCTIONS: frozenset[str] = frozenset(
    {
        # aggregates
        "count",
        "sum",
        "avg",
        "min",
        "max",
        "string_agg",
        "array_agg",
        "bool_and",
        "bool_or",
        "every",
        "stddev",
        "stddev_pop",
        "stddev_samp",
        "variance",
        "var_pop",
        "var_samp",
        "percentile_cont",
        "percentile_disc",
        "mode",
        "json_agg",
        "jsonb_agg",
        "json_object_agg",
        "jsonb_object_agg",
        # window
        "row_number",
        "rank",
        "dense_rank",
        "percent_rank",
        "cume_dist",
        "ntile",
        "lag",
        "lead",
        "first_value",
        "last_value",
        "nth_value",
        # strings
        "lower",
        "upper",
        "length",
        "char_length",
        "character_length",
        "octet_length",
        "substr",
        "substring",
        "position",
        "strpos",
        "trim",
        "btrim",
        "ltrim",
        "rtrim",
        "lpad",
        "rpad",
        "replace",
        "concat",
        "concat_ws",
        "left",
        "right",
        "initcap",
        "split_part",
        "repeat",
        "reverse",
        "starts_with",
        "format",
        "md5",
        "regexp_replace",
        "regexp_match",
        "regexp_matches",
        "regexp_like",
        "translate",
        "to_char",
        # numbers
        "abs",
        "ceil",
        "ceiling",
        "floor",
        "round",
        "trunc",
        "mod",
        "power",
        "sqrt",
        "sign",
        "greatest",
        "least",
        "width_bucket",
        "to_number",
        "div",
        "exp",
        "ln",
        "log",
        # date / time (stable)
        "now",
        "date_trunc",
        "date_part",
        "extract",
        "age",
        "to_date",
        "to_timestamp",
        "make_date",
        "make_interval",
        "make_timestamp",
        "date_bin",
        "justify_days",
        "justify_hours",
        "justify_interval",
        "timezone",
        # json
        "json_build_object",
        "jsonb_build_object",
        "json_build_array",
        "jsonb_build_array",
        "to_json",
        "to_jsonb",
        "row_to_json",
        "jsonb_extract_path",
        "jsonb_extract_path_text",
        "json_extract_path",
        "json_extract_path_text",
        "jsonb_array_length",
        "json_array_length",
        "jsonb_typeof",
        "json_typeof",
        "jsonb_array_elements",
        "jsonb_array_elements_text",
        "jsonb_each",
        "jsonb_each_text",
        "jsonb_object_keys",
        "jsonb_path_query",
        "jsonb_path_exists",
        "jsonb_pretty",
        # arrays and sets
        "array_length",
        "cardinality",
        "unnest",
        "array_to_string",
        "string_to_array",
        "array_position",
        "array_remove",
        "array_append",
        "array_cat",
        "generate_series",
        "generate_subscripts",
        # misc
        "coalesce",
        "nullif",
        "num_nulls",
        "num_nonnulls",
    }
)

# Explicit "why" for the dangerous functions the brief names, so the message is specific.
DENIED_FUNCTIONS: dict[str, str] = {
    "set_config": "changes a server setting",
    "current_setting": "reads server settings",
    "pg_sleep": "sleeps",
    "pg_sleep_for": "sleeps",
    "pg_sleep_until": "sleeps",
    "pg_advisory_lock": "takes an advisory lock",
    "pg_advisory_xact_lock": "takes an advisory lock",
    "pg_try_advisory_lock": "takes an advisory lock",
    "lo_import": "reads a server file",
    "lo_export": "writes a server file",
    "pg_read_file": "reads a server file",
    "pg_read_binary_file": "reads a server file",
    "pg_ls_dir": "lists a server directory",
    "nextval": "advances a sequence",
    "setval": "changes a sequence",
    "dblink": "opens a connection",
    "dblink_exec": "opens a connection",
    "pg_terminate_backend": "signals another session",
    "pg_cancel_backend": "signals another session",
    "pg_notify": "sends a notification",
    "txid_current": "assigns a transaction id",
    "random": "is volatile",
}

FORBIDDEN_SCHEMAS = frozenset({"pg_catalog", "information_schema", "pg_toast"})

# Statement node → message for the top-level kinds people will try.
STATEMENT_NAMES = {
    "InsertStmt": "INSERT",
    "UpdateStmt": "UPDATE",
    "DeleteStmt": "DELETE",
    "MergeStmt": "MERGE",
    "TruncateStmt": "TRUNCATE",
    "CopyStmt": "COPY",
    "CreateStmt": "CREATE TABLE",
    "CreateTableAsStmt": "CREATE TABLE AS",
    "DropStmt": "DROP",
    "AlterTableStmt": "ALTER TABLE",
    "IndexStmt": "CREATE INDEX",
    "GrantStmt": "GRANT",
    "VariableSetStmt": "SET",
    "VariableShowStmt": "SHOW",
    "ExplainStmt": "EXPLAIN",
    "DoStmt": "DO",
    "CallStmt": "CALL",
    "LockStmt": "LOCK",
    "TransactionStmt": "a transaction command",
    "VacuumStmt": "VACUUM",
    "ListenStmt": "LISTEN",
    "NotifyStmt": "NOTIFY",
    "CreateFunctionStmt": "CREATE FUNCTION",
    "ViewStmt": "CREATE VIEW",
    "DeclareCursorStmt": "DECLARE",
    "PrepareStmt": "PREPARE",
    "ExecuteStmt": "EXECUTE",
}
MODIFYING = {"InsertStmt", "UpdateStmt", "DeleteStmt", "MergeStmt"}
# Keyword to point at when the node itself carries no location.
STATEMENT_KEYWORD = {
    "InsertStmt": "INSERT",
    "UpdateStmt": "UPDATE",
    "DeleteStmt": "DELETE_P",
    "MergeStmt": "MERGE",
}


@dataclass(frozen=True)
class Position:
    offset: int  # 0-based, UTF-16 code units (CodeMirror document offset)
    line: int  # 1-based
    column: int  # 1-based, UTF-16 code units


@dataclass(frozen=True)
class Issue:
    code: str
    message: str
    position: Position | None
    exact: bool  # True when the position came from the parser/AST, not a keyword search


@dataclass
class Analysis:
    allowed: bool
    issues: list[Issue] = field(default_factory=list)
    tables: set[str] = field(default_factory=set)


class _Text:
    """Offset conversions for one input."""

    def __init__(self, sql: str) -> None:
        self.sql = sql
        self._bytes = sql.encode("utf-8")
        self._tokens: list[parser.Token] | None = None

    def char_from_byte(self, byte_offset: int) -> int:
        return len(self._bytes[:byte_offset].decode("utf-8", errors="ignore"))

    def position(self, char_offset: int) -> Position:
        before = self.sql[:char_offset]
        line = before.count("\n") + 1
        line_start = before.rfind("\n") + 1
        col16 = len(before[line_start:].encode("utf-16-le")) // 2 + 1
        off16 = len(before.encode("utf-16-le")) // 2
        return Position(off16, line, col16)

    def tokens(self) -> list[parser.Token]:
        if self._tokens is None:
            try:
                self._tokens = list(parser.scan(self.sql))
            except parser.ParseError:  # scanner errors just mean "no fallback position"
                self._tokens = []
        return self._tokens

    def keyword(self, name: str, after_char: int = 0) -> int | None:
        for token in self.tokens():
            if token.name == name and token.start >= after_char:
                return int(token.start)
        return None


def _walk(root: Any) -> Iterator[tuple[str, dict[str, Any]]]:
    """Yields (kind, body) for every node of libpg_query's JSON tree.

    Iterative: a UNION ALL chain is a left-deep tree hundreds of levels deep, and nested
    generators made the walk quadratic (0.7 s on 100 KB in spike S1).
    """
    stack: list[Any] = [root]
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
            for key, value in node.items():
                if key and key[0].isupper() and isinstance(value, dict):
                    yield key, value
                if isinstance(value, (dict, list)):
                    stack.append(value)
        elif isinstance(node, list):
            stack.extend(node)


def _names(items: list[dict[str, Any]]) -> list[str]:
    return [str(item["String"]["sval"]) for item in items if "String" in item]


def analyze_select(sql: str, tables: set[str] | frozenset[str] | None = None) -> Analysis:
    """Classifies `sql` as an allowed read-only query or not.

    `tables`: the session's own table names (lower case, schema `public`). When given, every
    relation must be one of them or a CTE name.
    """
    text = _Text(sql)
    issues: list[Issue] = []

    def add(
        code: str,
        message: str,
        byte_loc: int | None = None,
        char_loc: int | None = None,
        keyword: str | None = None,
        after_byte: int = 0,
    ) -> None:
        exact = True
        if char_loc is None and byte_loc is not None and byte_loc >= 0:
            char_loc = text.char_from_byte(byte_loc)
        if char_loc is None and keyword is not None:
            char_loc = text.keyword(keyword, text.char_from_byte(after_byte))
            exact = False
        position = text.position(char_loc) if char_loc is not None else None
        issues.append(Issue(code, message, position, exact))

    try:
        tree = json.loads(parser.parse_sql_json(sql))
    except parser.ParseError as error:
        message, char_index = error.args[0], error.args[1] if len(error.args) > 1 else None
        add("syntax", str(message), char_loc=char_index)
        return Analysis(False, issues)

    statements = tree.get("stmts", [])
    if not statements:
        add("empty", "There is no statement to run.")
        return Analysis(False, issues)
    if len(statements) > 1:
        # stmt_location is just after the previous ';', so point at the next token instead.
        after = text.char_from_byte(statements[1].get("stmt_location", 0))
        add(
            "multiple",
            "Run one statement at a time.",
            char_loc=next((t.start for t in text.tokens() if t.start >= after), after),
        )
        return Analysis(False, issues)

    raw = statements[0]
    stmt = raw["stmt"]
    kind = next(iter(stmt))
    stmt_start = raw.get("stmt_location", 0)
    if kind != "SelectStmt":
        name = STATEMENT_NAMES.get(kind, kind.removesuffix("Stmt"))
        add("not_select", f"Only SELECT queries can run here, not {name}.", byte_loc=stmt_start)
        return Analysis(False, issues)

    # CTE names visible anywhere in the statement (a simplification: no per-scope shadowing).
    cte_names: set[str] = set()
    for node_kind, body in _walk(stmt):
        if node_kind == "CommonTableExpr":
            cte_names.add(body["ctename"])

    used: set[str] = set()
    for node_kind, body in _walk(stmt):
        loc = body.get("location")
        if node_kind == "SelectStmt":
            if "intoClause" in body:
                add(
                    "select_into",
                    "SELECT INTO creates a table; it isn't allowed.",
                    keyword="INTO",
                    after_byte=stmt_start,
                )
            for _lock in body.get("lockingClause", []):
                add(
                    "locking",
                    "FOR UPDATE / FOR SHARE locks rows; it isn't allowed.",
                    keyword="FOR",
                    after_byte=stmt_start,
                )
        elif node_kind == "CommonTableExpr":
            inner = next(iter(body["ctequery"]))
            if inner in MODIFYING:
                add(
                    "modifying_cte",
                    f"A WITH query can't {STATEMENT_NAMES[inner]} (data-modifying CTE).",
                    keyword=STATEMENT_KEYWORD[inner],
                    after_byte=loc or 0,
                )
        elif node_kind in MODIFYING:
            pass  # reported through its CommonTableExpr
        elif node_kind == "RangeVar":
            schema = body.get("schemaname")
            rel = body["relname"]
            if schema in FORBIDDEN_SCHEMAS:
                add("catalog", f"System catalogs ({schema}.{rel}) can't be queried.", byte_loc=loc)
            elif schema is None and rel in cte_names:
                pass
            elif schema not in (None, "public"):
                add(
                    "unknown_relation",
                    f'There is no table "{schema}.{rel}" in this session.',
                    byte_loc=loc,
                )
            elif schema is None and rel.startswith("pg_") and (tables is None or rel not in tables):
                add("catalog", f"System catalogs ({rel}) can't be queried.", byte_loc=loc)
            elif tables is not None and rel not in tables:
                add("unknown_relation", f'There is no table "{rel}" in this session.', byte_loc=loc)
            else:
                used.add(rel)
        elif node_kind == "FuncCall":
            names = _names(body["funcname"])
            fname = names[-1]
            schema = names[0] if len(names) > 1 else None
            if schema is not None and schema != "pg_catalog":
                add("function", f'Function "{".".join(names)}" is not allowed.', byte_loc=loc)
            elif fname in DENIED_FUNCTIONS:
                add(
                    "function",
                    f"{fname}() {DENIED_FUNCTIONS[fname]}; it isn't allowed.",
                    byte_loc=loc,
                )
            elif fname not in ALLOWED_FUNCTIONS:
                add("function", f"Function {fname}() is not on the allowed list.", byte_loc=loc)
        elif node_kind == "ParamRef":
            add("parameter", "Parameters ($1) aren't supported.", byte_loc=loc)

    issues.sort(key=lambda i: i.position.offset if i.position else -1)
    return Analysis(not issues, issues, used)
