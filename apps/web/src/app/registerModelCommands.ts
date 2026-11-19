/**
 * US1 model commands and the actions behind them (T054, contracts/ui-commands.md). Buttons in the
 * Modeling Tools and Properties panels call the same actions as the keyboard shortcuts, so every
 * essential action has a non-drag, keyboard-reachable path (FR-090).
 */
import { discardPendingColumn, pendingColumn } from "./columnEntry";
import type { CommandRegistry } from "./commands";
import { type EditorStore } from "./store";
import { domIds, focusCanvas, focusLater, type UiStore } from "./ui";
import {
  addColumn,
  deleteColumn,
  deleteColumnImpact,
  moveColumn,
} from "@/domain/commands/columnCommands";
import { deleteForeignKey } from "@/domain/commands/fkCommands";
import { deleteIndex, deleteUniqueConstraint } from "@/domain/commands/keyCommands";
import {
  createTable,
  deleteTable,
  deleteTableImpact,
  renameTable,
} from "@/domain/commands/tableCommands";
import { findColumn, findForeignKey, findTable, type Model } from "@/domain/model";
import { deriveNames, displayName } from "@/domain/naming";

export interface ModelActions {
  createTable(): void;
  renameTable(tableId: string, name: string): string | null;
  requestDeleteTable(tableId: string): void;
  addColumn(tableId: string): void;
  requestDeleteColumn(columnId: string): void;
  moveColumn(columnId: string, direction: -1 | 1): void;
}

function tableLabel(model: Model, tableId: string): string {
  return findTable(model, tableId)?.name || "(unnamed)";
}

export function createModelActions(editor: EditorStore, ui: UiStore): ModelActions {
  const state = () => editor.getState();

  const actions: ModelActions = {
    createTable() {
      const result = state().dispatch(createTable());
      if (!result.ok) return;
      const table = result.model.schema.tables.at(-1);
      if (!table) return;
      state().select({ kind: "table", id: table.id });
      state().setFocusedTable(table.id);
      void focusLater(domIds.tableName);
    },

    renameTable(tableId, name) {
      const result = state().dispatch(renameTable(tableId, name));
      return result.ok ? null : result.reason;
    },

    requestDeleteTable(tableId) {
      const model = state().model;
      const impact = deleteTableImpact(model, tableId);
      if (!impact) return;
      const run = () => {
        state().dispatch(deleteTable(tableId));
        state().select(null);
        state().setFocusedTable(null);
      };
      if (!impact.needsConfirmation) {
        run();
        requestAnimationFrame(focusCanvas);
        return;
      }
      const names = deriveNames(model);
      const columns = impact.table.columns.length;
      ui.getState().openConfirm({
        title: `Delete table ${impact.table.name || "(unnamed)"}?`,
        description: `The table, its ${columns} column${columns === 1 ? "" : "s"}, keys, and indexes will be removed.`,
        items: impact.foreignKeys.map(
          (fk) =>
            `Relationship ${displayName(names, fk)} (${tableLabel(model, fk.childTableId)} → ${tableLabel(model, fk.parentTableId)})`,
        ),
        confirmLabel: "Delete",
        onConfirm: run,
      });
    },

    addColumn(tableId) {
      // An untouched column that Enter added is replaced, not kept (feature 006, FR-018).
      const pending = pendingColumn();
      if (pending) discardPendingColumn(editor, pending.columnId);
      const result = state().dispatch(addColumn(tableId));
      if (!result.ok) return;
      const column = findTable(result.model, tableId)?.columns.at(-1);
      if (column) void focusLater(domIds.columnName(column.id));
    },

    requestDeleteColumn(columnId) {
      const model = state().model;
      const impact = deleteColumnImpact(model, columnId);
      if (!impact) return;
      const run = () => state().dispatch(deleteColumn(columnId));
      if (!impact.needsConfirmation) {
        run();
        return;
      }
      const names = deriveNames(model);
      const pk = impact.table.primaryKey;
      const items = [
        ...(pk && impact.primaryKey
          ? [
              `Primary key ${displayName(names, pk)} (${impact.primaryKey === "dropped" ? "removed" : "column removed from it"})`,
            ]
          : []),
        ...impact.droppedUniqueConstraints.map(
          (u) => `Unique constraint ${displayName(names, u)} (removed)`,
        ),
        ...impact.shrunkUniqueConstraints.map(
          (u) => `Unique constraint ${displayName(names, u)} (column removed from it)`,
        ),
        ...impact.droppedIndexes.map((i) => `Index ${displayName(names, i)} (removed)`),
        ...impact.shrunkIndexes.map(
          (i) => `Index ${displayName(names, i)} (column removed from it)`,
        ),
        ...impact.foreignKeys.map((fk) => `Relationship ${displayName(names, fk)} (removed)`),
      ];
      ui.getState().openConfirm({
        title: `Delete column ${impact.column.name || "(unnamed)"}?`,
        description: `Column of table ${impact.table.name || "(unnamed)"}. These will also change:`,
        items,
        confirmLabel: "Delete",
        onConfirm: run,
      });
    },

    moveColumn(columnId, direction) {
      state().dispatch(moveColumn(columnId, direction));
    },
  };
  return actions;
}

/** Table targeted by table commands: the selected table, else the focused canvas table. */
function targetTableId(editor: EditorStore): string | null {
  const { selection, model } = editor.getState();
  if (selection?.kind === "table" && findTable(model, selection.id)) return selection.id;
  const focused = document.activeElement?.closest<HTMLElement>("[data-table-id]")?.dataset.tableId;
  return focused && findTable(model, focused) ? focused : null;
}

/** The element ID carried by the closest ancestor of the focused element with `attribute`. */
function focusedElementId(attribute: string): string | null {
  const element = document.activeElement?.closest<HTMLElement>(`[${attribute}]`);
  return element?.getAttribute(attribute) ?? null;
}

/** Foreign key targeted by fk.edit/fk.delete: focused in Properties, else selected on the canvas. */
function targetForeignKeyId(editor: EditorStore): string | null {
  const { selection, model } = editor.getState();
  const focused = focusedElementId("data-fk-id");
  if (focused && findForeignKey(model, focused)) return focused;
  if (selection?.kind === "foreignKey" && findForeignKey(model, selection.id)) {
    const inCanvas = document.activeElement?.closest('[data-region="canvas"]') !== null;
    return inCanvas ? selection.id : null;
  }
  return null;
}

export function registerModelCommands(
  registry: CommandRegistry,
  editor: EditorStore,
  ui: UiStore,
  actions: ModelActions = createModelActions(editor, ui),
): () => void {
  const hasTable = () => targetTableId(editor) !== null;
  const withTable = (run: (tableId: string) => void) => () => {
    const tableId = targetTableId(editor);
    if (tableId) run(tableId);
  };

  const offs = [
    registry.register({
      id: "table.create",
      title: "Create table",
      shortcuts: ["T"],
      scope: "global",
      run: () => actions.createTable(),
    }),
    registry.register({
      id: "table.rename",
      title: "Rename table",
      shortcuts: ["F2"],
      scope: "canvas",
      isEnabled: hasTable,
      // Feature 006 (FR-016, FR-017; changed): F2 edits the name in place on the canvas, the
      // focused column's if a column row has focus. Without a rendered table node (tests, no
      // canvas), it falls back to the panel's name field.
      run: withTable((tableId) => {
        editor.getState().select({ kind: "table", id: tableId });
        const columnId = focusedElementId("data-canvas-column-id");
        const node = document.querySelector(`[data-table-id="${tableId}"]`);
        if (columnId && findColumn(editor.getState().model, columnId)) {
          ui.getState().setInlineEdit({ kind: "column", id: columnId });
        } else if (node) {
          ui.getState().setInlineEdit({ kind: "table", id: tableId });
        } else {
          void focusLater(domIds.tableName);
        }
      }),
    }),
    registry.register({
      id: "fk.create",
      title: "Create relationship",
      shortcuts: ["R"],
      scope: "global",
      run: () => ui.getState().openRelationship({ childTableId: targetTableId(editor) }),
    }),
    registry.register({
      id: "fk.edit",
      title: "Edit relationship",
      shortcuts: [],
      scope: "global",
      isEnabled: () =>
        targetForeignKeyId(editor) !== null || editor.getState().selection?.kind === "foreignKey",
      run: () => {
        const id = targetForeignKeyId(editor) ?? editor.getState().selection?.id;
        if (id) void focusLater(`fk-on-delete-${id}`);
      },
    }),
    registry.register({
      id: "fk.delete",
      title: "Delete relationship",
      shortcuts: ["Delete"],
      scope: "global",
      isEnabled: () => targetForeignKeyId(editor) !== null,
      run: () => {
        const id = targetForeignKeyId(editor);
        if (!id) return;
        editor.getState().dispatch(deleteForeignKey(id));
        if (editor.getState().selection?.id === id) editor.getState().select(null);
      },
    }),
    registry.register({
      id: "column.delete",
      title: "Delete column",
      shortcuts: ["Delete"],
      scope: "global",
      isEnabled: () => focusedElementId("data-column-id") !== null,
      run: () => {
        const columnId = focusedElementId("data-column-id");
        if (columnId) actions.requestDeleteColumn(columnId);
      },
    }),
    registry.register({
      id: "table.delete",
      title: "Delete table",
      shortcuts: ["Delete"],
      scope: "canvas",
      isEnabled: hasTable,
      run: withTable((tableId) => actions.requestDeleteTable(tableId)),
    }),
    registry.register({
      id: "column.add",
      title: "Add column",
      shortcuts: ["C"],
      scope: "global",
      isEnabled: hasTable,
      run: withTable((tableId) => actions.addColumn(tableId)),
    }),
    registry.register({
      id: "column.edit",
      title: "Edit column",
      shortcuts: [],
      scope: "global",
      isEnabled: () =>
        focusedElementId("data-column-id") !== null ||
        (findTable(editor.getState().model, targetTableId(editor) ?? "")?.columns.length ?? 0) > 0,
      run: () => {
        const focused = focusedElementId("data-column-id");
        if (focused) {
          void focusLater(domIds.columnName(focused));
          return;
        }
        const tableId = targetTableId(editor);
        const column = tableId ? findTable(editor.getState().model, tableId)?.columns[0] : null;
        if (!tableId || !column) return;
        editor.getState().select({ kind: "table", id: tableId });
        void focusLater(domIds.columnName(column.id));
      },
    }),
    registry.register({
      id: "column.reorder",
      title: "Move column up / down",
      shortcuts: ["Alt+ArrowUp", "Alt+ArrowDown"],
      scope: "global",
      isEnabled: () => focusedElementId("data-column-id") !== null,
      run: (context) => {
        const columnId = focusedElementId("data-column-id");
        if (columnId) actions.moveColumn(columnId, context?.shortcut === "Alt+ArrowUp" ? -1 : 1);
      },
    }),
    registry.register({
      id: "pk.set",
      title: "Edit primary key",
      shortcuts: [],
      scope: "global",
      isEnabled: hasTable,
      run: withTable((tableId) => {
        editor.getState().select({ kind: "table", id: tableId });
        void focusLater("pk-add-column");
      }),
    }),
    registry.register({
      id: "unique.add",
      title: "Add unique constraint",
      shortcuts: [],
      scope: "global",
      isEnabled: hasTable,
      run: withTable((tableId) => {
        editor.getState().select({ kind: "table", id: tableId });
        void focusLater("unique-add");
      }),
    }),
    registry.register({
      id: "unique.edit",
      title: "Rename unique constraint",
      shortcuts: [],
      scope: "global",
      isEnabled: () => focusedElementId("data-unique-id") !== null,
      run: () => {
        const id = focusedElementId("data-unique-id");
        if (id) void focusLater(`unique-name-${id}`);
      },
    }),
    registry.register({
      id: "unique.delete",
      title: "Delete unique constraint",
      shortcuts: [],
      scope: "global",
      isEnabled: () => focusedElementId("data-unique-id") !== null,
      run: () => {
        const id = focusedElementId("data-unique-id");
        if (id) editor.getState().dispatch(deleteUniqueConstraint(id));
      },
    }),
    registry.register({
      id: "index.add",
      title: "Add index",
      shortcuts: [],
      scope: "global",
      isEnabled: hasTable,
      run: withTable((tableId) => {
        editor.getState().select({ kind: "table", id: tableId });
        void focusLater("index-add");
      }),
    }),
    registry.register({
      id: "index.edit",
      title: "Rename index",
      shortcuts: [],
      scope: "global",
      isEnabled: () => focusedElementId("data-index-id") !== null,
      run: () => {
        const id = focusedElementId("data-index-id");
        if (id) void focusLater(`index-name-${id}`);
      },
    }),
    registry.register({
      id: "index.delete",
      title: "Delete index",
      shortcuts: [],
      scope: "global",
      isEnabled: () => focusedElementId("data-index-id") !== null,
      run: () => {
        const id = focusedElementId("data-index-id");
        if (id) editor.getState().dispatch(deleteIndex(id));
      },
    }),
  ];
  return () => offs.forEach((off) => off());
}
