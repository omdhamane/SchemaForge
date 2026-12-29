/**
 * SQL Worksheet text helpers: split a worksheet into its statements, find the statement at the
 * cursor, and quote identifiers for insertion. The split is lexical only (PostgreSQL rules for
 * '…' strings, E'…' escapes, "…" identifiers, $tag$…$tag$ bodies, -- and nested block comments);
 * the schema engine's gate still decides what may run.
 */

export interface Statement {
  /** Offset of the statement's first character (after leading whitespace). */
  from: number;
  /** Offset just past its last character, before the `;` that ends it. */
  to: number;
  /** Offset just past the `;` that ends it, or `to` for the last statement without one. */
  end: number;
  text: string;
}

/** The statements of `doc`, without empty or comment-only ones. */
export function splitStatements(doc: string): Statement[] {
  const statements: Statement[] = [];
  let start = 0;
  let code = false;
  let i = 0;
  const n = doc.length;

  const close = (stop: number, end: number) => {
    if (code) {
      let from = start;
      while (from < stop && /\s/.test(doc[from]!)) from++;
      let to = stop;
      while (to > from && /\s/.test(doc[to - 1]!)) to--;
      statements.push({ from, to, end, text: doc.slice(from, to) });
    }
    start = end;
    code = false;
  };

  while (i < n) {
    const c = doc[i]!;
    const next = doc[i + 1];
    if (c === "-" && next === "-") {
      const eol = doc.indexOf("\n", i);
      i = eol < 0 ? n : eol + 1;
      continue;
    }
    if (c === "/" && next === "*") {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (doc[i] === "/" && doc[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (doc[i] === "*" && doc[i + 1] === "/") {
          depth--;
          i += 2;
        } else i++;
      }
      continue;
    }
    if (c === ";") {
      close(i, i + 1);
      i++;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    code = true;
    if (c === "'" || c === '"') {
      const escapes = c === "'" && /[eE]/.test(doc[i - 1] ?? "") && !/\w/.test(doc[i - 2] ?? "");
      i++;
      while (i < n) {
        if (escapes && doc[i] === "\\") i += 2;
        else if (doc[i] === c && doc[i + 1] === c) i += 2;
        else if (doc[i] === c) {
          i++;
          break;
        } else i++;
      }
      continue;
    }
    if (c === "$" && !/\w/.test(doc[i - 1] ?? "")) {
      const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(doc.slice(i, i + 64));
      if (tag) {
        const body = doc.indexOf(tag[0], i + tag[0].length);
        i = body < 0 ? n : body + tag[0].length;
        continue;
      }
    }
    i++;
  }
  close(n, n);
  return statements;
}

/**
 * The statement the cursor is in or just after: one whose range (with its `;`) holds the cursor,
 * else the last one before it on the same line or earlier, else the first after it.
 */
export function statementAt(statements: Statement[], cursor: number): Statement | null {
  let before: Statement | null = null;
  for (const statement of statements) {
    if (cursor >= statement.from && cursor <= statement.end) return statement;
    if (statement.end <= cursor) before = statement;
  }
  return before ?? statements[0] ?? null;
}

/** The SQL to run: the selection when there is one, else the statement at the cursor. */
export function runTarget(
  doc: string,
  selection: { from: number; to: number },
): { sql: string; from: number } {
  if (selection.to > selection.from) {
    const text = doc.slice(selection.from, selection.to);
    const lead = text.length - text.trimStart().length;
    return { sql: text.trim(), from: selection.from + lead };
  }
  const statement = statementAt(splitStatements(doc), selection.from);
  return statement ? { sql: statement.text, from: statement.from } : { sql: "", from: 0 };
}

const RESERVED = new Set(
  (
    "all analyse analyze and any array as asc asymmetric both case cast check collate column " +
    "constraint create current_catalog current_date current_role current_time current_timestamp " +
    "current_user default deferrable desc distinct do else end except false fetch for foreign " +
    "from grant group having in initially intersect into lateral leading limit localtime " +
    "localtimestamp not null offset on only or order placing primary references returning " +
    "select session_user some symmetric table then to trailing true union unique user using " +
    "variadic when where window with"
  ).split(" "),
);

/** `name` as a PostgreSQL identifier: bare when it can be, else double-quoted. */
export function quoteIdent(name: string): string {
  return /^[a-z_][a-z0-9_$]*$/.test(name) && !RESERVED.has(name)
    ? name
    : `"${name.replaceAll('"', '""')}"`;
}

/** The query a double-click on a table inserts. */
export function selectFrom(table: string): string {
  return `SELECT * FROM ${quoteIdent(table)} LIMIT 100`;
}
