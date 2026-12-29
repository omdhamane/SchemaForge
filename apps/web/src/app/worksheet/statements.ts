/**
 * Statement splitting for the SQL Worksheet (feature 019; FR-006, FR-007). Splits on semicolons
 * outside single-quoted strings, double-quoted identifiers, dollar-quoted bodies and comments, so
 * Run can send the statement at the cursor and the gutter can mark each statement's first line.
 * It is a UI helper only: the server's gate still checks whatever is sent.
 */

export interface Statement {
  /** Offset of the first non-blank character. */
  from: number;
  /** Offset just past the statement's last character (its semicolon, if any). */
  to: number;
  text: string;
}

/** Statements in `sql`, in order; blank or comment-only pieces are dropped. */
export function splitStatements(sql: string): Statement[] {
  const out: Statement[] = [];
  let meaningful = -1;
  const push = (end: number) => {
    if (meaningful >= 0) {
      const text = sql.slice(meaningful, end).trimEnd();
      out.push({ from: meaningful, to: meaningful + text.length, text });
    }
    meaningful = -1;
  };
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    if (ch === "-" && next === "-") {
      const end = sql.indexOf("\n", i);
      i = end < 0 ? sql.length : end + 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? sql.length : end + 2;
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (meaningful < 0) meaningful = i;
    if (ch === ";") {
      push(i + 1);
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) j += 2;
          else break;
        } else j += 1;
      }
      i = j + 1;
      continue;
    }
    if (ch === "$") {
      const tag = /^\$[A-Za-z_]?\w*\$/.exec(sql.slice(i))?.[0];
      if (tag) {
        const end = sql.indexOf(tag, i + tag.length);
        i = end < 0 ? sql.length : end + tag.length;
        continue;
      }
    }
    i += 1;
  }
  push(sql.length);
  return out;
}

/**
 * The statement at `pos`: the one containing it, else the nearest one before it (a cursor after a
 * semicolon still means the statement just typed), else the first after it.
 */
export function statementAt(list: readonly Statement[], pos: number): Statement | null {
  let before: Statement | null = null;
  for (const statement of list) {
    if (pos >= statement.from && pos <= statement.to) return statement;
    if (statement.to < pos) before = statement;
  }
  return before ?? list[0] ?? null;
}
