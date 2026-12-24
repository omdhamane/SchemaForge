/**
 * State of the "Generate SQL" dialog (feature 003, data-model section 10).
 *
 * idle → requesting → preview | refused | unavailable; "Try again" requests again; closing
 * returns to idle and focus to the control that opened the dialog. No transition touches the
 * model or its undo history (FR-005).
 */
import { createStore, type StoreApi } from "zustand";
import type { SchemaSource } from "@/domain/export/fileName";
import type { Model } from "@/domain/model";
import { sqlFileName } from "./fileName";
import type { Issue } from "@/domain/validation/engine";
import type { SqlResult } from "./requestSql";

export type SqlExportStatus = "idle" | "requesting" | "preview" | "refused" | "unavailable";

export interface SqlExportState {
  status: SqlExportStatus;
  sql: string;
  warnings: Issue[];
  issues: Issue[];
  message: string;
  /** Whether the model sent had any tables (the preview says so when it had none). */
  hasTables: boolean;
  /** The model as it was sent, for naming the elements issues point at. */
  model: Model | null;
  /** Download name for the current script. */
  fileName: string | null;
  /** Element focused when the dialog opened; focus returns there on close. */
  returnFocus: HTMLElement | null;
  generate(): Promise<void>;
  retry(): Promise<void>;
  close(): void;
  /** Closes without returning focus: the activated issue's element takes it (FR-004). */
  closeForIssue(): void;
}

export type SqlExportStore = StoreApi<SqlExportState>;

export interface SqlExportDeps {
  getModel(): Model;
  /** The open schema, for the download name. */
  getSource(): SchemaSource;
  request(model: Model): Promise<SqlResult>;
}

const activeElement = () =>
  document.activeElement instanceof HTMLElement && document.activeElement !== document.body
    ? document.activeElement
    : null;

export function createSqlExportStore(deps: SqlExportDeps): SqlExportStore {
  let latest = 0;
  return createStore<SqlExportState>()((set, get) => {
    const run = async () => {
      const model = deps.getModel();
      const ticket = ++latest;
      set({
        status: "requesting",
        hasTables: model.schema.tables.length > 0,
        model,
        fileName: sqlFileName(deps.getSource()),
      });
      const result = await deps.request(model);
      // A closed dialog or a newer request makes this answer irrelevant.
      if (ticket !== latest || get().status !== "requesting") return;
      switch (result.kind) {
        case "preview":
          set({ status: "preview", sql: result.sql, warnings: result.warnings, issues: [] });
          break;
        case "refused":
          set({ status: "refused", issues: result.issues, message: result.message, sql: "" });
          break;
        case "unavailable":
          set({ status: "unavailable", sql: "" });
          break;
      }
    };
    return {
      status: "idle",
      sql: "",
      warnings: [],
      issues: [],
      message: "",
      hasTables: false,
      model: null,
      fileName: null,
      returnFocus: null,
      generate: async () => {
        if (get().status === "idle") set({ returnFocus: activeElement() });
        await run();
      },
      retry: run,
      close: () => {
        latest++;
        set({ status: "idle", sql: "", warnings: [], issues: [], message: "" });
      },
      closeForIssue: () => {
        set({ returnFocus: null });
        get().close();
      },
    };
  });
}

let appStore: SqlExportStore | null = null;

/** The application's SQL export store, bound to the editor's model and file name. */
export function appSqlExportStore(deps: SqlExportDeps): SqlExportStore {
  appStore ??= createSqlExportStore(deps);
  return appStore;
}
