/**
 * Asks the schema engine, through the API gateway, for the model's SQL (feature 003, FR-002,
 * FR-004, FR-005, FR-007). The model is sent exactly as "Save" writes it, unsaved changes
 * included. The result is one of three outcomes the dialog shows; the model is never changed.
 *
 * Anything other than a script or a refusal (no connection, an 8-second timeout, 401, 413, 429,
 * 5xx, the dev proxy's 502, or a body that doesn't match the contract) is "unavailable". The
 * editor's 8 s exceeds the gateway's 5 s engine timeout, so the gateway's 504 normally arrives
 * first and the message still shows within SC-005's 10 s.
 */
import type { SchemaEngineClient } from "@/lib/api/client";
import { createSchemaEngineClient } from "@/lib/api/client";
import type { Model } from "@/domain/model";
import { serialize } from "@/domain/serialization/serialize";
import type { Issue } from "@/domain/validation/engine";

export const REQUEST_TIMEOUT_MS = 8000;

export type SqlResult =
  | { kind: "preview"; sql: string; warnings: Issue[] }
  | { kind: "refused"; issues: Issue[]; message: string }
  | { kind: "unavailable"; correlationId: string };

export interface RequestSqlOptions {
  client?: SchemaEngineClient;
  newRequestId?: () => string;
  timeoutMs?: number;
}

let defaultClient: SchemaEngineClient | null = null;

const SEVERITIES = new Set(["error", "warning"]);
const TARGET_KINDS = new Set([
  "table",
  "column",
  "primaryKey",
  "uniqueConstraint",
  "index",
  "foreignKey",
]);

/** True when `value` has the Issue shape from the contract (the body is not trusted blindly). */
function isIssue(value: unknown): value is Issue {
  if (value === null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.code === "string" &&
    typeof v.message === "string" &&
    typeof v.targetId === "string" &&
    (v.tableId === null || typeof v.tableId === "string") &&
    SEVERITIES.has(v.severity as string) &&
    TARGET_KINDS.has(v.targetKind as string)
  );
}

const isIssueList = (value: unknown): value is Issue[] =>
  Array.isArray(value) && value.every(isIssue);

function interpret(status: number, body: unknown): SqlResult | null {
  if (body === null || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (status === 200 && typeof b.sql === "string" && isIssueList(b.warnings)) {
    return { kind: "preview", sql: b.sql, warnings: b.warnings };
  }
  if (status === 422 && typeof b.message === "string") {
    if (b.code === "MODEL_INVALID" && isIssueList(b.issues)) {
      return { kind: "refused", issues: b.issues, message: b.message };
    }
    if (b.code === "DOCUMENT_REFUSED") {
      // The editor only sends models it can open, so this means the two disagree.
      return { kind: "refused", issues: [], message: b.message };
    }
  }
  return null;
}

/** Statuses the contract answers with an envelope that simply means "not now". */
const KNOWN_UNAVAILABLE = new Set([401, 413, 429, 500, 502, 503, 504]);

export async function requestSql(
  model: Model,
  options: RequestSqlOptions = {},
): Promise<SqlResult> {
  const client = options.client ?? (defaultClient ??= createSchemaEngineClient());
  const correlationId = (options.newRequestId ?? (() => crypto.randomUUID()))();
  const unavailable: SqlResult = { kind: "unavailable", correlationId };
  const body = serialize(model);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  try {
    const { data, error, response } = await client.POST("/api/v1/generate-sql", {
      params: { header: { "X-Request-ID": correlationId } },
      // The generated type is the canonical model; the bytes are exactly what Save writes.
      body: model as never,
      bodySerializer: () => body,
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
    });
    const result = interpret(response.status, data ?? error);
    if (result) return result;
    if (!KNOWN_UNAVAILABLE.has(response.status)) {
      console.warn("SQL export: unexpected response", { correlationId, status: response.status });
    }
    return unavailable;
  } catch (cause) {
    // A body that isn't JSON makes the client throw while parsing; network errors and the
    // timeout abort also land here.
    if (cause instanceof SyntaxError) {
      console.warn("SQL export: unexpected response", { correlationId, status: 200 });
    }
    return unavailable;
  } finally {
    clearTimeout(timer);
  }
}
