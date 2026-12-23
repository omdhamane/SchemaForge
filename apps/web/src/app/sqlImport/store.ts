/**
 * The "Import SQL" dialog's state (feature 007; FR-001 - FR-007, data-model §6,
 * contracts/import-ui.md). Two steps: the script (pasted or chosen), then the review. On confirm
 * the model is laid out with the editor's auto-layout and either opened as a new local model
 * (signed out; after the unsaved-changes question) or saved as a new project (signed in).
 *
 * Feature 014: the script's INSERT rows are matched and checked (rows.ts). A script with tables
 * brings its rows into the new model; a script with only INSERTs, read while a schema with tables
 * is open in the editor, adds its rows to that schema ("rows" mode, one undoable command).
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { ImportedValues } from "@/domain/commands/dataCommands";
import { createIdFactory, type IdFactory } from "@/domain/ids";
import { deepFreeze, type Model } from "@/domain/model";
import { placeRows, type TableRowCount } from "./rows";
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
  /** Feature 014: "new" model or project, or "rows" added to the open schema. */
  mode: "new" | "rows";
  /** Rows that will be imported, per table, and their total. */
  rowCounts: TableRowCount[];
  rowTotal: number;
  /** Rows mode: table ID → rows to append to the open schema. */
  pendingRows: Record<string, ImportedValues[]>;
  /** Error items plus imported rows that fail a data check. */
  problems: number;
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
  /** Feature 014: the schema open in the editor, or null (dashboard, or no editor model). */
  openSchema?(): Model | null;
  /** Feature 014: appends rows to the open schema in one command; a reason when refused. */
  addRows?(rows: Record<string, ImportedValues[]>): { ok: true } | { ok: false; reason: string };
  /** IDs for the imported rows (tests inject a deterministic factory). */
  ids?(): IdFactory;
}

const DEFAULT_PROJECT_NAME = "Imported schema";
const utf8Bytes = (text: string) => new TextEncoder().encode(text).byteLength;
const plural = (n: number, one: string) =>
  `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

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
  mode: "new" as const,
  rowCounts: [],
  rowTotal: 0,
  pendingRows: {},
  problems: 0,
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
      const { summary } = result;
      const inserts = result.inserts ?? [];
      const readAs = result.readAs ?? "postgresql";
      // Rows go to the script's own tables; an INSERT-only script fills the open schema.
      const open =
        result.model.schema.tables.length === 0 && inserts.length > 0
          ? (deps.openSchema?.() ?? null)
          : null;
      const mode = open && open.schema.tables.length > 0 ? "rows" : "new";
      const target = mode === "rows" ? open! : result.model;
      const placed = placeRows(target, inserts, readAs, (deps.ids ?? createIdFactory)());
      const report = [...result.report, ...placed.report].sort((a, b) => a.line - b.line);
      const flagged = placed.report.filter((item) => item.severity === "flagged").length;
      const items = report.length;
      set({
        status: "ready",
        step: "review",
        summary,
        report,
        model: mode === "new" ? placed.model : result.model,
        mode,
        rowCounts: placed.counts,
        rowTotal: placed.total,
        pendingRows: mode === "rows" ? placed.rows : {},
        problems: summary.errors + flagged,
        readAs,
        announcement:
          `Read ${plural(summary.statements, "statement")}: ` +
          (mode === "rows"
            ? `${plural(placed.total, "row")} to add to the open schema, `
            : `${plural(summary.tables, "table")}, ` +
              `${plural(summary.relationships, "relationship")}, ` +
              (inserts.length > 0 ? `${plural(placed.total, "row")}, ` : "")) +
          `${plural(items, "item")} in the report.`,
        announceId: get().announceId + 1,
      });
    },

    back: () => set({ step: "script", status: "idle" }),

    async confirm() {
      const { model, projectName, mode, pendingRows, rowTotal, rowCounts } = get();
      if (mode === "rows") {
        if (rowTotal === 0 || !deps.addRows) return false;
        const added = deps.addRows(pendingRows);
        if (!added.ok) {
          set({ projectError: `The rows couldn't be added: ${added.reason}` });
          return false;
        }
        set({
          open: false,
          status: "idle",
          announcement: `Added ${plural(rowTotal, "row")} to ${plural(rowCounts.length, "table")}.`,
          announceId: get().announceId + 1,
        });
        return true;
      }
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
        announcement:
          `Imported ${plural(tables, "table")}` +
          (rowTotal > 0 ? ` and ${plural(rowTotal, "row")}.` : "."),
        announceId: get().announceId + 1,
      });
      return true;
    },
  }));
}
