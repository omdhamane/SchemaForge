/**
 * Asks the schema engine, through the gateway, to read a PostgreSQL or SQL Server script (feature
 * 007; FR-054, FR-057, FR-058; feature 012: the `dialect` to read it with, and the one used). The script goes as raw `text/plain`; the answer is checked against the
 * contract's shapes and the document is opened with the editor's own rules (`safeParse`), so a
 * body the editor wouldn't open is never shown. Feature 014: the INSERT rows come back as read
 * (`inserts`); the editor matches and checks them (rows.ts).
 */
import type { SchemaEngineClient } from "@/lib/api/client";
import { createSchemaEngineClient } from "@/lib/api/client";
import type { Model } from "@/domain/model";
import { safeParse } from "@/domain/serialization/parse";

export const IMPORT_TIMEOUT_MS = 8000;
export const MAX_SQL_BYTES = 1024 * 1024;

/** "flagged" (feature 014) is the editor's own: an imported row that fails a data check. */
export type ReportSeverity = "skipped" | "changed" | "error" | "flagged";
/** What the user chose (feature 012). */
export type SqlDialect = "auto" | "postgresql" | "sqlserver";
/** The rules the engine read the script with. */
export type ReadDialect = "postgresql" | "sqlserver";

export interface ReportItem {
  code: string;
  severity: ReportSeverity;
  line: number;
  column?: number;
  element?: string;
  message: string;
}

export interface ImportSummary {
  tables: number;
  columns: number;
  primaryKeys: number;
  uniqueConstraints: number;
  indexes: number;
  relationships: number;
  statements: number;
  skipped: number;
  changed: number;
  errors: number;
  /** Feature 014: rows read from INSERT statements; absent from older engines. */
  rows?: number;
}

/** Feature 014: a literal from an INSERT's VALUES; `{ default: true }` is DEFAULT. */
export type InsertValue = string | null | { default: true };

/** Feature 014: an INSERT ... VALUES statement as the engine read it (not matched to tables). */
export interface ImportInsert {
  table: string;
  line: number;
  column: number;
  columns: string[] | null;
  rows: Array<{ line: number; values: InsertValue[] }>;
}

export type ImportResult =
  | {
      kind: "ready";
      model: Model;
      summary: ImportSummary;
      report: ReportItem[];
      /** Absent from engines before feature 012: PostgreSQL. */
      readAs?: ReadDialect;
      /** Feature 014; always set by requestImport (empty from older engines). */
      inserts?: ImportInsert[];
    }
  | { kind: "refused"; message: string }
  | { kind: "unavailable"; correlationId: string };

const SUMMARY_KEYS: Array<keyof ImportSummary> = [
  "tables",
  "columns",
  "primaryKeys",
  "uniqueConstraints",
  "indexes",
  "relationships",
  "statements",
  "skipped",
  "changed",
  "errors",
];
const SEVERITIES = new Set<ReportSeverity>(["skipped", "changed", "error"]);

const isName = (value: unknown) => typeof value === "string" && value.length > 0;
const isValue = (value: unknown) =>
  value === null ||
  typeof value === "string" ||
  (typeof value === "object" && (value as Record<string, unknown>).default === true);

const isInsert = (value: unknown): value is ImportInsert => {
  if (value === null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    isName(v.table) &&
    Number.isInteger(v.line) &&
    Number.isInteger(v.column) &&
    (v.columns === null || (Array.isArray(v.columns) && v.columns.every(isName))) &&
    Array.isArray(v.rows) &&
    v.rows.every(
      (row: unknown) =>
        row !== null &&
        typeof row === "object" &&
        Number.isInteger((row as Record<string, unknown>).line) &&
        Array.isArray((row as Record<string, unknown>).values) &&
        ((row as Record<string, unknown>).values as unknown[]).every(isValue),
    )
  );
};

const isSummary = (value: unknown): value is ImportSummary =>
  value !== null &&
  typeof value === "object" &&
  SUMMARY_KEYS.every((k) => Number.isInteger((value as Record<string, unknown>)[k]));

const isItem = (value: unknown): value is ReportItem => {
  if (value === null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.code === "string" &&
    SEVERITIES.has(v.severity as ReportSeverity) &&
    Number.isInteger(v.line) &&
    typeof v.message === "string" &&
    (v.column === undefined || Number.isInteger(v.column)) &&
    (v.element === undefined || typeof v.element === "string")
  );
};

/** Refusals whose message the user should read (size, encoding, statement cap, parse time). */
const REFUSAL_CODES = new Set([
  "REQUEST_TOO_LARGE",
  "SQL_REFUSED",
  "IMPORT_TIMEOUT",
  "UNSUPPORTED_MEDIA_TYPE",
]);

let defaultClient: SchemaEngineClient | null = null;

export interface RequestImportOptions {
  client?: SchemaEngineClient;
  newRequestId?: () => string;
  timeoutMs?: number;
  dialect?: SqlDialect;
}

export async function requestImport(
  sql: string,
  options: RequestImportOptions = {},
): Promise<ImportResult> {
  const client = options.client ?? (defaultClient ??= createSchemaEngineClient());
  const correlationId = (options.newRequestId ?? (() => crypto.randomUUID()))();
  const unavailable: ImportResult = { kind: "unavailable", correlationId };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? IMPORT_TIMEOUT_MS);
  try {
    const { data, error, response } = await client.POST("/api/v1/import-sql", {
      params: {
        header: { "X-Request-ID": correlationId },
        query: { dialect: options.dialect ?? "auto" },
      },
      body: sql,
      bodySerializer: (body: string) => body,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      signal: controller.signal,
    });
    const body = (data ?? error) as unknown;
    if (response.status === 200 && body !== null && typeof body === "object") {
      const b = body as Record<string, unknown>;
      const inserts = b.inserts ?? [];
      if (
        isSummary(b.summary) &&
        Array.isArray(b.report) &&
        b.report.every(isItem) &&
        Array.isArray(inserts) &&
        inserts.every(isInsert)
      ) {
        const opened = safeParse(new TextEncoder().encode(JSON.stringify(b.document)));
        if (opened.ok) {
          return {
            kind: "ready",
            model: opened.model,
            summary: b.summary,
            report: b.report,
            readAs: b.dialect === "sqlserver" ? "sqlserver" : "postgresql",
            inserts,
          };
        }
      }
      console.warn("SQL import: unexpected response", { correlationId });
      return unavailable;
    }
    if (body !== null && typeof body === "object") {
      const b = body as Record<string, unknown>;
      if (
        typeof b.code === "string" &&
        REFUSAL_CODES.has(b.code) &&
        typeof b.message === "string"
      ) {
        return { kind: "refused", message: b.message };
      }
    }
    return unavailable;
  } catch {
    // Network errors, the timeout and a body that isn't JSON.
    return unavailable;
  } finally {
    clearTimeout(timer);
  }
}
