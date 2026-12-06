/**
 * Name rules SF-V001–SF-V006 (T048, FR-011, FR-036, Edge Cases; SF-V006 added by feature 003,
 * research R14).
 * Case-insensitive comparison = Unicode default lowercase, no locale, no trimming (naming.md).
 */
import reservedKeywords from "contracts/naming/postgresql-17-reserved-keywords.json";
import type { Model } from "../../model";
import { MAX_IDENTIFIER_BYTES, utf8ByteLength } from "../../naming";
import { isBlankAscii } from "../../text";
import type { Rule, RuleHit, TargetKind } from "../engine";

const RESERVED: ReadonlySet<string> = new Set(reservedKeywords);
/**
 * SF-V004 accepts letters of either case: a mixed-case name like "Customer" is quoted in the
 * generated SQL so PostgreSQL keeps its case, which is what the modeler meant, so it is not
 * worth a warning. Only special characters (and a leading digit) still warn.
 */
const PLAIN_IDENTIFIER_ANY_CASE = /^[A-Za-z_][A-Za-z0-9_$]*$/;

interface NamedElement {
  targetKind: TargetKind;
  targetId: string;
  tableId: string;
  /** null = unnamed constraint (uses a derived name; not checked). */
  name: string | null;
  label: string;
}

function namedElements(model: Model): NamedElement[] {
  const out: NamedElement[] = [];
  for (const t of model.schema.tables) {
    out.push({ targetKind: "table", targetId: t.id, tableId: t.id, name: t.name, label: "Table" });
    for (const c of t.columns) {
      out.push({
        targetKind: "column",
        targetId: c.id,
        tableId: t.id,
        name: c.name,
        label: "Column",
      });
    }
    if (t.primaryKey) {
      out.push({
        targetKind: "primaryKey",
        targetId: t.primaryKey.id,
        tableId: t.id,
        name: t.primaryKey.name,
        label: "Primary key",
      });
    }
    for (const u of t.uniqueConstraints) {
      out.push({
        targetKind: "uniqueConstraint",
        targetId: u.id,
        tableId: t.id,
        name: u.name,
        label: "Unique constraint",
      });
    }
    for (const i of t.indexes) {
      out.push({
        targetKind: "index",
        targetId: i.id,
        tableId: t.id,
        name: i.name,
        label: "Index",
      });
    }
  }
  for (const fk of model.schema.foreignKeys) {
    out.push({
      targetKind: "foreignKey",
      targetId: fk.id,
      tableId: fk.childTableId,
      name: fk.name,
      label: "Foreign key",
    });
  }
  return out;
}

const isBlank = (name: string) => isBlankAscii(name);
/** U+0000 can't appear anywhere in PostgreSQL SQL text, not even in a quoted identifier. */
const hasNul = (name: string) => name.includes(String.fromCharCode(0));
const isTooLong = (name: string) => utf8ByteLength(name) > MAX_IDENTIFIER_BYTES;
const hit = (e: NamedElement, message: string): RuleHit => ({
  targetKind: e.targetKind,
  targetId: e.targetId,
  tableId: e.tableId,
  message,
});

/** Reports every element of each case-insensitive duplicate group except the lowest ID. */
function duplicatesExceptLowest<T extends { id: string; name: string }>(items: readonly T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = item.name.toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.values()].flatMap((group) =>
    [...group].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(1),
  );
}

export const V001: Rule = {
  code: "SF-V001",
  severity: "error",
  check: (model) =>
    duplicatesExceptLowest(model.schema.tables).map((t) => ({
      targetKind: "table",
      targetId: t.id,
      tableId: t.id,
      message: `Table name "${t.name}" is already used by another table`,
    })),
};

export const V002: Rule = {
  code: "SF-V002",
  severity: "error",
  check: (model) =>
    namedElements(model)
      .filter((e) => e.name !== null && isBlank(e.name))
      .map((e) => hit(e, `${e.label} name is empty`)),
};

export const V003: Rule = {
  code: "SF-V003",
  severity: "error",
  check: (model) =>
    namedElements(model)
      .filter((e) => e.name !== null && !isBlank(e.name) && isTooLong(e.name))
      .map((e) => hit(e, `${e.label} name is longer than ${MAX_IDENTIFIER_BYTES} bytes`)),
};

export const V004: Rule = {
  code: "SF-V004",
  severity: "warning",
  check: (model) =>
    namedElements(model).flatMap((e) => {
      if (e.name === null || isBlank(e.name) || isTooLong(e.name) || hasNul(e.name)) return [];
      if (RESERVED.has(e.name.toLowerCase())) {
        return [hit(e, `${e.label} name "${e.name}" is a reserved word and must be quoted`)];
      }
      if (!PLAIN_IDENTIFIER_ANY_CASE.test(e.name)) {
        return [hit(e, `${e.label} name "${e.name}" needs quoting (use letters, digits, _)`)];
      }
      return [];
    }),
};

export const V005: Rule = {
  code: "SF-V005",
  severity: "error",
  check: (model) => {
    const explicit = namedElements(model).filter(
      (e): e is NamedElement & { name: string } =>
        e.targetKind !== "table" &&
        e.targetKind !== "column" &&
        e.name !== null &&
        !isBlank(e.name),
    );
    const byId = new Map(explicit.map((e) => [e.targetId, e]));
    return duplicatesExceptLowest(explicit.map((e) => ({ id: e.targetId, name: e.name }))).map(
      (d) => {
        const e = byId.get(d.id) as NamedElement;
        return hit(e, `Name "${d.name}" is already used by another constraint or index`);
      },
    );
  },
};

export const V006: Rule = {
  code: "SF-V006",
  severity: "error",
  check: (model) =>
    namedElements(model)
      .filter((e) => e.name !== null && hasNul(e.name))
      .map((e) =>
        hit(e, `${e.label} name contains a NUL character, which PostgreSQL does not accept`),
      ),
};

export const NAME_RULES: readonly Rule[] = [V001, V002, V003, V004, V005, V006];
