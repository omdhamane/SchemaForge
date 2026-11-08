/**
 * Canvas keyboard navigation and movement (T095, FR-061, FR-090, US-6 #3–#4,
 * contracts/ui-commands.md focus model).
 *
 * - `canvas.focusNext` (→ / ↓, End = last) and `canvas.focusPrev` (← / ↑, Home = first) move focus
 *   between tables in a stable order: lowercase name, then exact name, then ID. Selection follows
 *   focus, so Properties shows the focused table. Focus does not wrap at either end.
 * - `table.move` (Shift+Arrow) moves the focused table one 16 px grid step; Ctrl/Cmd+Shift+Arrow
 *   moves four steps. Each press is one `moveTable` change.
 *
 * All three are canvas-scoped and use non-character keys, so they work with single-key shortcuts
 * turned off and never fire while typing in a field (shortcuts.ts). The canvas controller scrolls
 * the focused table into view (WCAG 2.4.11).
 */
import { moveTable } from "@/domain/commands/layoutCommands";
import { findTable, type Model } from "@/domain/model";
import { tabStopTableId, tablesInFocusOrder } from "./canvasSelectors";
import { getCanvasController } from "./canvasController";
import type { CommandRegistry } from "./commands";
import type { EditorStore } from "./store";

/** One keyboard move: the canvas grid size. */
export const MOVE_STEP = 16;
/** Ctrl/Cmd+Shift+Arrow moves this many steps. */
export const LARGE_MOVE_STEPS = 4;

export type FocusMove = "next" | "prev" | "first" | "last";

/** The table that receives focus after `move` from `currentId` (null when there are no tables). */
export function adjacentTableId(
  model: Model,
  currentId: string | null,
  move: FocusMove,
): string | null {
  const order = tablesInFocusOrder(model);
  if (order.length === 0) return null;
  if (move === "first") return order[0]!.id;
  if (move === "last") return order.at(-1)!.id;
  const index = currentId ? order.findIndex((t) => t.id === currentId) : -1;
  if (index === -1) return order[0]!.id;
  const next = Math.min(order.length - 1, Math.max(0, index + (move === "next" ? 1 : -1)));
  return order[next]!.id;
}

const DIRECTIONS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Pixel offset for a `table.move` shortcut such as "Shift+ArrowLeft" or "Mod+Shift+ArrowDown". */
export function moveOffset(shortcut: string | undefined): { dx: number; dy: number } | null {
  if (!shortcut) return null;
  const parts = shortcut.split("+");
  const direction = DIRECTIONS[parts.at(-1) ?? ""];
  if (!direction) return null;
  const step = MOVE_STEP * (parts.includes("Mod") ? LARGE_MOVE_STEPS : 1);
  return { dx: direction[0] * step, dy: direction[1] * step };
}

const ARROWS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"] as const;

/** The table whose canvas node has keyboard focus. */
function focusedCanvasTableId(model: Model): string | null {
  const id = document.activeElement?.closest<HTMLElement>("[data-table-id]")?.dataset.tableId;
  return id && findTable(model, id) ? id : null;
}

/**
 * Give a table the canvas focus: it becomes the roving tab stop and the selection, is scrolled
 * into view, and receives keyboard focus. Also used by the palette's "Go to table" list (T096).
 */
export function focusCanvasTable(editor: EditorStore, tableId: string): void {
  const state = editor.getState();
  state.setFocusedTable(tableId);
  state.select({ kind: "table", id: tableId });
  const controller = getCanvasController();
  if (controller) controller.focusTable(tableId);
  else document.querySelector<HTMLElement>(`[data-table-id="${tableId}"]`)?.focus();
}

export function registerCanvasKeyboardCommands(
  registry: CommandRegistry,
  editor: EditorStore,
): () => void {
  const hasTables = () => editor.getState().model.schema.tables.length > 0;
  const focusTable = (tableId: string) => focusCanvasTable(editor, tableId);

  const moveFocus = (shortcut: string | undefined, fallback: FocusMove) => {
    const { model, focusedTableId } = editor.getState();
    const move: FocusMove = shortcut === "Home" ? "first" : shortcut === "End" ? "last" : fallback;
    const current = focusedCanvasTableId(model) ?? tabStopTableId(model, focusedTableId);
    const target = adjacentTableId(model, current, move);
    if (target) focusTable(target);
  };

  const offs = [
    registry.register({
      id: "canvas.focusNext",
      title: "Focus next table (End: last table)",
      shortcuts: ["ArrowRight", "ArrowDown", "End"],
      scope: "canvas",
      isEnabled: hasTables,
      run: (context) => moveFocus(context?.shortcut, "next"),
    }),
    registry.register({
      id: "canvas.focusPrev",
      title: "Focus previous table (Home: first table)",
      shortcuts: ["ArrowLeft", "ArrowUp", "Home"],
      scope: "canvas",
      isEnabled: hasTables,
      run: (context) => moveFocus(context?.shortcut, "prev"),
    }),
    registry.register({
      id: "table.move",
      title: "Move table one grid step (with Ctrl/Cmd: four steps)",
      shortcuts: [...ARROWS.map((a) => `Shift+${a}`), ...ARROWS.map((a) => `Mod+Shift+${a}`)],
      scope: "canvas",
      isEnabled: () => focusedCanvasTableId(editor.getState().model) !== null,
      run: (context) => {
        const state = editor.getState();
        const tableId = focusedCanvasTableId(state.model);
        const offset = moveOffset(context?.shortcut);
        const position = tableId ? state.model.layout.tables[tableId] : undefined;
        if (!tableId || !offset || !position) return;
        state.dispatch(
          moveTable(tableId, { x: position.x + offset.dx, y: position.y + offset.dy }),
        );
        getCanvasController()?.focusTable(tableId);
      },
    }),
  ];
  return () => offs.forEach((off) => off());
}
