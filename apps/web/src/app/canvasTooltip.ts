/**
 * Canvas tooltips: key details of a table, column or relationship, shown on pointer hover and on
 * keyboard focus. One tooltip at a time. It follows WCAG 1.4.13: Escape dismisses it without
 * moving the pointer or focus, the pointer can move onto it without it closing, and it stays until
 * the pointer or focus leaves.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import { deriveCardinality } from "@/domain/cardinality";
import { formatDataType } from "@/domain/dataTypes";
import { findTable, type Model, type Table } from "@/domain/model";
import { deriveNames, displayName } from "@/domain/naming";

export type TooltipKind = "table" | "column" | "relationship";

/** Viewport coordinates of the element (or pointer position) the tooltip is placed against. */
export interface TooltipAnchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface TooltipTarget {
  kind: TooltipKind;
  id: string;
  anchor: TooltipAnchor;
  /** "focus" tooltips close on blur; "pointer" tooltips close when the pointer leaves. */
  source: "pointer" | "focus";
}

export interface TooltipState {
  target: TooltipTarget | null;
  /** Shows a tooltip now (focus) or after a short delay (pointer). */
  show(target: TooltipTarget): void;
  /** Hides the tooltip after a short grace period, so the pointer can move onto it. */
  hideSoon(source: TooltipTarget["source"]): void;
  /** Keeps a tooltip open (the pointer reached it). */
  keep(): void;
  hide(): void;
}

export const TOOLTIP_ID = "sf-canvas-tooltip";
export const SHOW_DELAY_MS = 300;
export const HIDE_DELAY_MS = 150;

const anchorOf = (element: Element): TooltipAnchor => {
  const r = element.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};

export function createTooltipStore(): StoreApi<TooltipState> {
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
  };
  return createStore<TooltipState>()((set, get) => ({
    target: null,
    show: (target) => {
      const current = get().target;
      if (current && current.kind === target.kind && current.id === target.id) {
        clear();
        if (current.source === "pointer" && target.source === "focus") set({ target });
        return;
      }
      clear();
      // Focus wins over hover: don't let a pointer passing by replace a keyboard tooltip.
      if (current?.source === "focus" && target.source === "pointer") return;
      if (target.source === "focus" || current) set({ target });
      else showTimer = setTimeout(() => set({ target }), SHOW_DELAY_MS);
    },
    hideSoon: (source) => {
      clearTimeout(showTimer);
      const current = get().target;
      if (current && current.source !== source) return;
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => set({ target: null }), HIDE_DELAY_MS);
    },
    keep: () => clearTimeout(hideTimer),
    hide: () => {
      clear();
      if (get().target) set({ target: null });
    },
  }));
}

export const tooltipStore = createTooltipStore();

/** Shows the tooltip for `element` (a table node, column row or relationship). */
export function showTooltipFor(
  kind: TooltipKind,
  id: string,
  element: Element,
  source: TooltipTarget["source"],
): void {
  tooltipStore.getState().show({ kind, id, anchor: anchorOf(element), source });
}

export interface TooltipDetails {
  title: string;
  lines: string[];
}

const nameOf = (name: string) => name || "(unnamed)";

function columnNames(table: Table | undefined, ids: readonly string[]): string {
  return ids.map((id) => nameOf(table?.columns.find((c) => c.id === id)?.name ?? "")).join(", ");
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** What the tooltip says for `kind`/`id`, or null if the element no longer exists. */
export function tooltipDetails(model: Model, kind: TooltipKind, id: string): TooltipDetails | null {
  const { tables, foreignKeys } = model.schema;
  if (kind === "table") {
    const table = findTable(model, id);
    if (!table) return null;
    const pk = table.primaryKey?.columnIds ?? [];
    const outgoing = foreignKeys.filter((f) => f.childTableId === id);
    const incoming = foreignKeys.filter((f) => f.parentTableId === id && f.childTableId !== id);
    const tableName = (tid: string) => nameOf(findTable(model, tid)?.name ?? "");
    const unique = (names: string[]) => [...new Set(names)].join(", ");
    const lines = [
      plural(table.columns.length, "column"),
      pk.length > 0 ? `Primary key: ${columnNames(table, pk)}` : "No primary key",
    ];
    if (outgoing.length > 0) {
      lines.push(`References: ${unique(outgoing.map((f) => tableName(f.parentTableId)))}`);
    }
    if (incoming.length > 0) {
      lines.push(`Referenced by: ${unique(incoming.map((f) => tableName(f.childTableId)))}`);
    }
    if (table.indexes.length > 0) lines.push(plural(table.indexes.length, "index"));
    if (table.uniqueConstraints.length > 0) {
      lines.push(plural(table.uniqueConstraints.length, "unique constraint"));
    }
    return { title: `Table ${nameOf(table.name)}`, lines };
  }
  if (kind === "column") {
    for (const table of tables) {
      const column = table.columns.find((c) => c.id === id);
      if (!column) continue;
      const lines = [formatDataType(column), column.nullable ? "Nullable" : "NOT NULL"];
      if (table.primaryKey?.columnIds.includes(id)) lines.push("Primary key");
      for (const fk of foreignKeys) {
        const index = fk.childTableId === table.id ? fk.childColumnIds.indexOf(id) : -1;
        if (index === -1) continue;
        const parent = findTable(model, fk.parentTableId);
        const parentColumn = parent?.columns.find((c) => c.id === fk.parentColumnIds[index]);
        lines.push(
          `Foreign key → ${nameOf(parent?.name ?? "")}.${nameOf(parentColumn?.name ?? "")}`,
        );
      }
      if (column.identity) lines.push("Identity");
      if (column.default !== null) lines.push(`Default: ${column.default}`);
      return { title: `${nameOf(table.name)}.${nameOf(column.name)}`, lines };
    }
    return null;
  }
  const fk = foreignKeys.find((f) => f.id === id);
  if (!fk) return null;
  const child = findTable(model, fk.childTableId);
  const parent = findTable(model, fk.parentTableId);
  const derived = deriveCardinality(model, fk);
  const lines = [
    `${nameOf(child?.name ?? "")}(${columnNames(child, fk.childColumnIds)}) → ${nameOf(
      parent?.name ?? "",
    )}(${columnNames(parent, fk.parentColumnIds)})`,
    derived
      ? `${derived.cardinality === "ONE_TO_ONE" ? "One-to-one" : "One-to-many"}, ${derived.parentOptionality.toLowerCase()}`
      : "Broken reference",
    `On delete: ${fk.onDelete}`,
    `On update: ${fk.onUpdate}`,
  ];
  return { title: `Relationship ${displayName(deriveNames(model), fk)}`, lines };
}
