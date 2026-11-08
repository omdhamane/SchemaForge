/** T079 — activating a validation issue focuses its target (FR-071, SC-008). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFocusIssue, issueFieldId } from "@/app/focusIssue";
import { createEditorStore, type EditorStore } from "@/app/store";
import { createUiStore, domIds, type UiStore } from "@/app/ui";
import { createValidationEngine, type Issue } from "@/domain/validation/engine";
import { testContext } from "../../support/domain";

let editor: EditorStore;
let ui: UiStore;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  editor = createEditorStore({ ids: testContext().ids, engine: createValidationEngine() });
  ui = createUiStore();
  document.body.innerHTML = "";
});

const issue = (
  targetKind: Issue["targetKind"],
  targetId: string,
  severity: Issue["severity"] = "error",
): Issue => ({
  code: "SF-V002",
  severity,
  targetKind,
  targetId,
  tableId: "tbl_T",
  message: "m",
});

describe("focusIssue", () => {
  it.each([
    ["table", "tbl_T", domIds.tableName],
    ["column", "col_C", domIds.columnName("col_C")],
    ["primaryKey", "pk_P", "pk-add-column"],
    ["uniqueConstraint", "uq_U", "unique-name-uq_U"],
    ["index", "idx_I", "index-name-idx_I"],
    ["foreignKey", "fk_F", "fk-on-delete-fk_F"],
  ] as const)("selects a %s target and focuses its Properties field", async (kind, id, field) => {
    document.body.innerHTML = `<input id="${field}" />`;
    await createFocusIssue(editor, ui)(issue(kind, id));
    expect(editor.getState().selection).toEqual({ kind, id });
    expect(issueFieldId(kind, id)).toBe(field);
    expect(document.activeElement?.id).toBe(field);
  });

  it("asks the canvas to center the issue's table and gives that table the canvas tab stop", async () => {
    await createFocusIssue(editor, ui)(issue("column", "col_C"));
    expect(ui.getState().reveal).toMatchObject({ tableId: "tbl_T" });
    expect(editor.getState().focusedTableId).toBe("tbl_T");
    const first = ui.getState().reveal?.nonce;
    await createFocusIssue(editor, ui)(issue("column", "col_C"));
    expect(ui.getState().reveal?.nonce).not.toBe(first); // re-centers even for the same table
  });

  it("records the highlight (target and severity) for the canvas and Properties", async () => {
    await createFocusIssue(editor, ui)(issue("index", "idx_I", "warning"));
    expect(ui.getState().issueHighlight).toEqual({
      targetKind: "index",
      targetId: "idx_I",
      tableId: "tbl_T",
      severity: "warning",
    });
  });

  it("closes nothing and selects nothing for an issue without a table (defensive)", async () => {
    await createFocusIssue(editor, ui)({ ...issue("foreignKey", "fk_F"), tableId: null });
    expect(ui.getState().reveal).toBeNull();
    expect(editor.getState().selection).toEqual({ kind: "foreignKey", id: "fk_F" });
  });
});
