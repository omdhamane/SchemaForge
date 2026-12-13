/**
 * The "Import SQL" dialog's state (feature 007; FR-001 - FR-007, data-model §6,
 * contracts/import-ui.md). Two steps: the script (pasted or chosen), then the review. On confirm
 * the model is laid out with the editor's auto-layout and either opened as a new local model
 * (signed out; after the unsaved-changes question) or saved as a new project (signed in).
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import { deepFreeze, type Model } from "@/domain/model";
import {
  MAX_SQL_BYTES,
  type ImportResult,
  type ImportSummary,
  type ReadDialect,
  type ReportItem,
  type SqlDialect,
} from "./requestImport";

export type ImportStatus = "idle" | "reading" | "ready" | "refused" | "unavailable" | "creating";

export interface ImportSqlState {
  open: boolean;
  step: "script" | "review";
  text: string;
  /** Feature 012: the dialect to read with ("auto" detects SQL Server), and the one used. */
  dialect: SqlDialect;
  readAs: ReadDialect | null;
  sourceName: string | null;
  status: ImportStatus;
  error: string | null;
  summary: ImportSummary | null;
  report: ReportItem[];
  model: Model | null;
  projectName: string;
  projectError: string | null;
  /** Polite announcement text; `announceId` changes so repeats are spoken. */
  announcement: string;
  announceId: number;
  openDialog(): void;
  close(): void;
  setText(text: string): void;
  setDialect(dialect: SqlDialect): void;
  setProjectName(name: string): void;
  chooseFile(file: { name: string; size: number; text(): Promise<string> }): Promise<void>;
  read(): Promise<void>;
  back(): void;
  confirm(): Promise<boolean>;
}

export type ImportSqlStore = StoreApi<ImportSqlState>;

export interface ImportSqlDeps {
  request(sql: string, dialect: SqlDialect): Promise<ImportResult>;
  /** Table positions for the model (the editor's auto-layout). */
  layout(model: Model): Promise<Record<string, { x: number; y: number }>>;
  signedIn(): boolean;
  /** Signed out: asks about unsaved changes (true = go on), then opens the model. */
  openLocal(model: Model): Promise<boolean>;
  /** Signed in: creates a project with the model (serialized like Save); `message` when refused. */
  createProject(name: string, model: Model): Promise<{ ok: true } | { ok: false; message: string }>;
}

const DEFAULT_PROJECT_NAME = "Imported schema";
const utf8Bytes = (text: string) => new TextEncoder().encode(text).byteLength;

const initial = {
  open: false,
  step: "script" as const,
  text: "",
  dialect: "auto" as SqlDialect,
  readAs: null,
  sourceName: null,
  status: "idle" as const,
  error: null,
  summary: null,
  report: [],
  model: null,
  projectName: DEFAULT_PROJECT_NAME,
  projectError: null,
};

export function createImportSqlStore(deps: ImportSqlDeps): ImportSqlStore {
  return createStore<ImportSqlState>()((set, get) => ({
    ...initial,
    announcement: "",
    announceId: 0,

    openDialog: () => set({ ...initial, open: true }),
    close: () => set({ open: false, status: "idle" }),
    setText: (text) => set({ text, error: null, status: "idle" }),
    setDialect: (dialect) => set({ dialect, error: null, status: "idle" }),
    setProjectName: (projectName) => set({ projectName, projectError: null }),

    async chooseFile(file) {
      if (file.size > MAX_SQL_BYTES) {
        set({ status: "refused", error: "The file is larger than 1 MB." });
        return;
      }
      const text = await file.text();
      const sourceName = file.name.replace(/\.sql$/i, "") || null;
      set({
        text,
        sourceName,
        projectName: sourceName ?? DEFAULT_PROJECT_NAME,
        status: "idle",
        error: null,
      });
    },

    async read() {
      const { text, dialect } = get();
      if (utf8Bytes(text) > MAX_SQL_BYTES) {
        set({ status: "refused", error: "The script is larger than 1 MB." });
        return;
      }
      set({ status: "reading", error: null });
      const result = await deps.request(text, dialect);
      if (result.kind === "refused") {
        set({ status: "refused", error: result.message });
        return;
      }
      if (result.kind === "unavailable") {
        set({
          status: "unavailable",
          error: "SQL import is temporarily unavailable. Try again in a moment.",
        });
        return;
      }
      const { summary, report, model } = result;
      const items = report.length;
      set({
        status: "ready",
        step: "review",
        summary,
        report,
        model,
        readAs: result.readAs ?? "postgresql",
        announcement:
          `Read ${summary.statements} statement${summary.statements === 1 ? "" : "s"}: ` +
          `${summary.tables} table${summary.tables === 1 ? "" : "s"}, ` +
          `${summary.relationships} relationship${summary.relationships === 1 ? "" : "s"}, ` +
          `${items} item${items === 1 ? "" : "s"} in the report.`,
        announceId: get().announceId + 1,
      });
    },

    back: () => set({ step: "script", status: "idle" }),

    async confirm() {
      const { model, projectName } = get();
      // Nothing to import (no table): never an empty model or project.
      if (!model || model.schema.tables.length === 0) return false;
      set({ status: "creating", projectError: null });
      // Without positions (layout failed), the editor places the tables itself.
      const positions = await deps.layout(model).catch(() => ({}));
      const laidOut = deepFreeze({
        ...model,
        layout: { ...model.layout, tables: { ...positions } },
      }) as Model;
      if (deps.signedIn()) {
        const name = projectName.trim() || DEFAULT_PROJECT_NAME;
        const created = await deps.createProject(name, laidOut);
        if (!created.ok) {
          set({ status: "ready", projectError: created.message });
          return false;
        }
      } else if (!(await deps.openLocal(laidOut))) {
        set({ status: "ready" });
        return false;
      }
      const tables = laidOut.schema.tables.length;
      set({
        open: false,
        status: "idle",
        announcement: `Imported ${tables} table${tables === 1 ? "" : "s"}.`,
        announceId: get().announceId + 1,
      });
      return true;
    },
  }));
}
