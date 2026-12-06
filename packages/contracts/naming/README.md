# Naming contract artifacts

Shared by the TypeScript editor (feature 001) and the Python schema engine (feature 003).
Normative rules: `specs/001-visual-schema-editor/contracts/naming.md`.

## `postgresql-17-reserved-keywords.json`

Sorted, lowercase array of the 101 key words that PostgreSQL 17 treats as reserved. A table,
column, or constraint name in this list (compared case-insensitively) gets warning **SF-V004**
("reserved word"). Letter case alone doesn't trigger SF-V004 (feature 009, ADR-0015), but SQL
generation still quotes names with uppercase letters.

- **Source**: PostgreSQL 17 documentation, Appendix C "SQL Key Words", Table C.1,
  <https://www.postgresql.org/docs/17/sql-keywords-appendix.html>
- **Retrieved**: 2026-11-06
- **Included categories** (PostgreSQL column of Table C.1):
  - "reserved" (56) and "reserved, requires `AS`" (22) — 78 words
  - "reserved (can be function or type)" (20) and
    "reserved (can be function or type), requires `AS`" (3) — 23 words
- **Excluded**: "non-reserved" and "non-reserved (cannot be function or type)".

The "requires `AS`" note only concerns use as a column alias without `AS`; those words are still
reserved, so they are included. The totals match PostgreSQL's `src/include/parser/kwlist.h`
(78 `RESERVED_KEYWORD` + 23 `TYPE_FUNC_NAME_KEYWORD`).

The list is pinned: it changes only together with a contract version bump.
