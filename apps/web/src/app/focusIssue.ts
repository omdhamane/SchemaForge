/**
 * Activating a validation issue (T081, FR-071, SC-008): select the target, give its table the
 * canvas tab stop, ask the canvas to center that table, highlight the target, and focus the
 * matching Properties field once it has rendered.
 */
import { dataGridStore } from "./data/store";
import type { EditorStore } from "./store";
import { domIds, type UiStore } from "./ui";
import type { Issue, TargetKind } from "@/domain/validation/engine";

/** DOM id of the Properties field to focus for a target. */
export function issueFieldId(kind: TargetKind, id: string): string {
  switch (kind) {
    case "table":
      return domIds.tableName;
    case "column":
      return domIds.columnName(id);
    case "primaryKey":
      return "pk-add-column";
    case "uniqueConstraint":
      return `unique-name-${id}`;
    case "index":
      return `index-name-${id}`;
    case "foreignKey":
      return `fk-on-delete-${id}`;
    case "row":
      // Feature 010: the data grid focuses the cell itself (dataGridStore.open).
      return `data-row-${id}`;
  }
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export function createFocusIssue(editor: EditorStore, ui: UiStore) {
  return async function focusIssue(issue: Issue): Promise<void> {
    const state = editor.getState();
    if (issue.targetKind === "row") {
      // Feature 010: a data issue opens the table's rows at the cell.
      if (issue.tableId) {
        dataGridStore.getState().open(issue.tableId, {
          rowId: issue.targetId,
          columnId: issue.columnId ?? null,
        });
      }
      return;
    }
    state.select({ kind: issue.targetKind, id: issue.targetId });
    ui.getState().setIssueHighlight({
      targetKind: issue.targetKind,
      targetId: issue.targetId,
      tableId: issue.tableId,
      severity: issue.severity,
    });
    if (issue.tableId) {
      state.setFocusedTable(issue.tableId);
      ui.getState().revealTable(issue.tableId);
    }
    // Wait for React to render the Properties panel for the new selection (commit + layout).
    await nextFrame();
    await nextFrame();
    const field = document.getElementById(issueFieldId(issue.targetKind, issue.targetId));
    const fallback = document.querySelector<HTMLElement>(
      `[data-issue-target="${CSS.escape(issue.targetId)}"]`,
    );
    (field ?? fallback)?.focus();
  };
}
