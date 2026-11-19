/**
 * Canvas actions of feature 006 (contracts/ui-commands.md "New commands"):
 * - `nodes.search` (Mod+Shift+F; Modeling Tools "Search Nodes") opens Search Nodes (FR-025, FR-026);
 * - `relationship.createFrom` (table and column menus) opens the relationship dialog with the
 *   table, and the column if one is focused, as the child side (FR-021);
 * - `table.moveDialog` (table menu "Move…") opens the Move dialog, moving a table without dragging
 *   (FR-041, WCAG 2.5.7).
 */
import { findColumn, findTable } from "@/domain/model";
import type { CommandRegistry } from "./commands";
import type { EditorStore } from "./store";
import type { UiStore } from "./ui";

/** The table a canvas action applies to: the focused canvas table, else the selected one. */
export function actionTableId(editor: EditorStore): string | null {
  const { selection, model } = editor.getState();
  const focused = document.activeElement?.closest<HTMLElement>("[data-table-id]")?.dataset.tableId;
  if (focused && findTable(model, focused)) return focused;
  if (selection?.kind === "table" && findTable(model, selection.id)) return selection.id;
  if (selection?.kind === "column") return findColumn(model, selection.id)?.table.id ?? null;
  return null;
}

/** The focused column (a canvas row or a properties column editor), if any. */
function focusedColumnId(editor: EditorStore): string | null {
  const element = document.activeElement?.closest<HTMLElement>(
    "[data-canvas-column-id], [data-column-id]",
  );
  const id = element?.dataset.canvasColumnId ?? element?.dataset.columnId ?? null;
  return id && findColumn(editor.getState().model, id) ? id : null;
}

export function registerCanvasActions(
  registry: CommandRegistry,
  editor: EditorStore,
  ui: UiStore,
): () => void {
  const editable = () => editor.getState().readOnlyReason === null;
  const offs = [
    registry.register({
      id: "nodes.search",
      title: "Search nodes",
      shortcuts: ["Mod+Shift+F"],
      scope: "global",
      isEnabled: () => editor.getState().model.schema.tables.length > 0,
      run: () => ui.getState().setSearchOpen(true),
    }),
    registry.register({
      id: "relationship.createFrom",
      title: "Add relationship…",
      shortcuts: [],
      scope: "global",
      isEnabled: () =>
        editable() &&
        editor.getState().model.schema.tables.length >= 2 &&
        actionTableId(editor) !== null,
      run: () => {
        const columnId = focusedColumnId(editor);
        const tableId = columnId
          ? (findColumn(editor.getState().model, columnId)?.table.id ?? null)
          : actionTableId(editor);
        if (tableId)
          ui.getState().openRelationship({ childTableId: tableId, childColumnId: columnId });
      },
    }),
    registry.register({
      id: "table.moveDialog",
      title: "Move table…",
      shortcuts: [],
      scope: "global",
      isEnabled: () => editable() && actionTableId(editor) !== null,
      run: () => {
        const tableId = actionTableId(editor);
        if (tableId) ui.getState().setMoveTable(tableId);
      },
    }),
  ];
  return () => offs.forEach((off) => off());
}
