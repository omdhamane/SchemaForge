/**
 * Canvas tooltip state and content (feature 009, FR-006 – FR-008, research R2,
 * contracts/ui.md). One tooltip at a time, for a table, a column or a relationship.
 *
 * - Hover opens it after {@link HOVER_DELAY_MS}; keyboard focus opens it at once.
 * - Leaving the trigger closes it after {@link LEAVE_GRACE_MS}, unless the pointer moves onto the
 *   tooltip (WCAG 1.4.13 "hoverable"). Blur, Esc and drags close it (CanvasTooltip, SchemaCanvas).
 * Content is derived from the live model, so it follows edits while open.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import { formatDataType } from "@/domain/dataTypes";
import { findForeignKey, findTable, type ForeignKey, type Model, type Table } from "@/domain/model";
import { relationshipSummary } from "./relationshipSummary";

export const HOVER_DELAY_MS = 500;
export const LEAVE_GRACE_MS = 150;
/** The table tooltip lists at most this many relationships. */
export const MAX_LISTED_RELATIONSHIPS = 5;
export const CANVAS_TOOLTIP_ID = "canvas-tooltip";

export type TooltipKind = "table" | "column" | "relationship";

export interface TooltipTarget {
  kind: TooltipKind;
  id: string;
  anchor: Element;
  via: "hover" | "focus";
}

export interface CanvasTooltipState {
  target: TooltipTarget | null;
  /** True during a drag (move table, create relationship): nothing opens. */
  suppressed: boolean;
  hoverStart(kind: TooltipKind, id: string, anchor: Element): void;
  hoverEnd(): void;
  /** The pointer entered or left the tooltip itself. */
  tooltipEnter(): void;
  tooltipLeave(): void;
  focus(kind: TooltipKind, id: string, anchor: Element): void;
  blur(anchor: Element): void;
  close(): void;
  setSuppressed(suppressed: boolean): void;
}

export type CanvasTooltipStore = StoreApi<CanvasTooltipState>;

export function createCanvasTooltipStore(): CanvasTooltipStore {
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  let leaveTimer: ReturnType<typeof setTimeout> | undefined;
  const clearTimers = () => {
    clearTimeout(hoverTimer);
    clearTimeout(leaveTimer);
    hoverTimer = leaveTimer = undefined;
  };
  return createStore<CanvasTooltipState>()((set, get) => {
    const scheduleClose = () => {
      clearTimeout(leaveTimer);
      leaveTimer = setTimeout(() => set({ target: null }), LEAVE_GRACE_MS);
    };
    return {
      target: null,
      suppressed: false,
      hoverStart(kind, id, anchor) {
        if (get().suppressed) return;
        clearTimeout(leaveTimer);
        const open = get().target;
        if (open && open.kind === kind && open.id === id) return;
        clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => {
          if (!get().suppressed) set({ target: { kind, id, anchor, via: "hover" } });
        }, HOVER_DELAY_MS);
      },
      hoverEnd() {
        clearTimeout(hoverTimer);
        if (get().target?.via === "hover") scheduleClose();
      },
      tooltipEnter() {
        clearTimeout(leaveTimer);
      },
      tooltipLeave() {
        if (get().target?.via === "hover") scheduleClose();
      },
      focus(kind, id, anchor) {
        if (get().suppressed) return;
        clearTimers();
        set({ target: { kind, id, anchor, via: "focus" } });
      },
      blur(anchor) {
        if (get().target?.anchor === anchor) {
          clearTimers();
          set({ target: null });
        }
      },
      close() {
        clearTimers();
        if (get().target) set({ target: null });
      },
      setSuppressed(suppressed) {
        if (suppressed) {
          clearTimers();
          set({ suppressed, target: null });
        } else set({ suppressed });
      },
    };
  });
}

/** The editor's canvas tooltip. */
export const canvasTooltipStore: CanvasTooltipStore = createCanvasTooltipStore();

/**
 * True when focus should open the tooltip: keyboard (or programmatic) focus, not a pointer click,
 * which focuses the table too. Environments without `:focus-visible` count every focus.
 */
export function isKeyboardFocus(element: Element): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return true;
  }
}

export interface TooltipContent {
  title: string;
  lines: string[];
}

const nameOf = (name: string) => name || "(unnamed)";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function columnNames(table: Table | undefined, ids: readonly string[]): string {
  return ids.map((id) => nameOf(table?.columns.find((c) => c.id === id)?.name ?? id)).join(", ");
}

/** "order (customer_id) → customer (id)". */
function relationshipLine(model: Model, fk: ForeignKey): string {
  const child = findTable(model, fk.childTableId);
  const parent = findTable(model, fk.parentTableId);
  const childName = child ? nameOf(child.name) : fk.childTableId;
  const parentName = parent ? nameOf(parent.name) : fk.parentTableId;
  return `${childName} (${columnNames(child, fk.childColumnIds)}) → ${parentName} (${columnNames(parent, fk.parentColumnIds)})`;
}

export function tableTooltip(model: Model, tableId: string): TooltipContent | null {
  const table = findTable(model, tableId);
  if (!table) return null;
  const pk = table.primaryKey;
  const fks = model.schema.foreignKeys.filter(
    (f) => f.childTableId === tableId || f.parentTableId === tableId,
  );
  const lines = [
    plural(table.columns.length, "column"),
    pk && pk.columnIds.length > 0
      ? `Primary key: ${columnNames(table, pk.columnIds)}`
      : "No primary key",
    plural(fks.length, "relationship"),
    ...fks.slice(0, MAX_LISTED_RELATIONSHIPS).map((f) => relationshipLine(model, f)),
  ];
  if (fks.length > MAX_LISTED_RELATIONSHIPS) {
    lines.push(`and ${fks.length - MAX_LISTED_RELATIONSHIPS} more`);
  }
  return { title: nameOf(table.name), lines };
}

export function columnTooltip(model: Model, columnId: string): TooltipContent | null {
  for (const table of model.schema.tables) {
    const column = table.columns.find((c) => c.id === columnId);
    if (!column) continue;
    const lines = [formatDataType(column), column.nullable ? "Nullable" : "NOT NULL"];
    if (table.primaryKey?.columnIds.includes(columnId)) lines.push("Primary key");
    for (const fk of model.schema.foreignKeys) {
      const index = fk.childTableId === table.id ? fk.childColumnIds.indexOf(columnId) : -1;
      if (index === -1) continue;
      const parent = findTable(model, fk.parentTableId);
      const parentColumn = fk.parentColumnIds[index];
      const target = parent
        ? `${nameOf(parent.name)}.${columnNames(parent, parentColumn ? [parentColumn] : [])}`
        : fk.parentTableId;
      lines.push(`Foreign key → ${target}`);
    }
    if (column.identity) lines.push("Identity");
    return { title: `${nameOf(table.name)}.${nameOf(column.name)}`, lines };
  }
  return null;
}

export function relationshipTooltip(model: Model, fkId: string): TooltipContent | null {
  const fk = findForeignKey(model, fkId);
  if (!fk) return null;
  const summary = relationshipSummary(model, fk);
  return {
    title: fk.name ?? "Relationship",
    lines: [
      relationshipLine(model, fk),
      summary ?? "Broken relationship",
      `On delete: ${fk.onDelete} · On update: ${fk.onUpdate}`,
    ],
  };
}

export function tooltipContent(model: Model, kind: TooltipKind, id: string): TooltipContent | null {
  if (kind === "table") return tableTooltip(model, id);
  if (kind === "column") return columnTooltip(model, id);
  return relationshipTooltip(model, id);
}
