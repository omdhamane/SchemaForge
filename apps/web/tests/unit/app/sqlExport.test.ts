/**
 * SQL export request helper and file name (feature 003, T050; FR-002, FR-003, FR-007).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestSql } from "@/app/sqlExport/requestSql";
import { sqlFileName } from "@/app/sqlExport/fileName";
import { createSchemaEngineClient } from "@/lib/api/client";
import type { Model } from "@/domain/model";
import { serialize } from "@/domain/serialization/serialize";
import { FIXTURES_DIR } from "../../support/paths";

const model = (): Model =>
  JSON.parse(readFileSync(join(FIXTURES_DIR, "valid/junction-table.json"), "utf8")) as Model;

function fakeFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn(
    async (_request: Request) =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json", ...headers },
      }),
  );
}

const WARNING = {
  code: "SF-V004",
  severity: "warning",
  targetKind: "table",
  targetId: "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E",
  tableId: "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E",
  message: 'Table name "order" is a reserved word and must be quoted',
};

describe("requestSql", () => {
  it("posts the model exactly as Save writes it, with a fresh request ID", async () => {
    const fetchMock = fakeFetch(200, { sql: "BEGIN;\nCOMMIT;\n", warnings: [] });
    const m = model();
    await requestSql(m, {
      client: createSchemaEngineClient(fetchMock as unknown as typeof fetch),
      newRequestId: () => "11111111-1111-4111-8111-111111111111",
    });
    const request = fetchMock.mock.calls[0]![0];
    expect(new URL(request.url).pathname).toBe("/api/v1/generate-sql");
    expect(request.method).toBe("POST");
    expect(request.headers.get("Content-Type")).toMatch(/^application\/json/);
    expect(request.headers.get("X-Request-ID")).toBe("11111111-1111-4111-8111-111111111111");
    expect(await request.text()).toBe(serialize(m));
  });

  it("uses a different UUID for every request by default", async () => {
    const fetchMock = fakeFetch(200, { sql: "", warnings: [] });
    const client = createSchemaEngineClient(fetchMock as unknown as typeof fetch);
    await requestSql(model(), { client });
    await requestSql(model(), { client });
    const ids = fetchMock.mock.calls.map(([r]) => r.headers.get("X-Request-ID"));
    expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("maps 200 to a preview with the exact script and its warnings", async () => {
    const sql = "-- header\n\nBEGIN;\nCOMMIT;\n";
    const fetchMock = fakeFetch(200, { sql, warnings: [WARNING] });
    const result = await requestSql(model(), {
      client: createSchemaEngineClient(fetchMock as unknown as typeof fetch),
    });
    expect(result).toEqual({ kind: "preview", sql, warnings: [WARNING] });
  });
});

describe("requestSql refusals (US2, T059)", () => {
  const ERROR = {
    code: "SF-V062",
    severity: "error",
    targetKind: "foreignKey",
    targetId: "fk_01JDG000000000000000000001",
    tableId: "tbl_01JDG000000000000000000002",
    message: "customer_id (text) and id (bigint) have incompatible types",
  };

  it("maps 422 MODEL_INVALID to a refusal with every issue", async () => {
    const fetchMock = fakeFetch(422, {
      code: "MODEL_INVALID",
      message: "SQL can't be generated: the model has 1 error.",
      correlationId: "c-1",
      issues: [ERROR, WARNING],
      summary: { errors: 1, warnings: 1 },
    });
    const result = await requestSql(model(), {
      client: createSchemaEngineClient(fetchMock as unknown as typeof fetch),
    });
    expect(result).toEqual({
      kind: "refused",
      issues: [ERROR, WARNING],
      message: "SQL can't be generated: the model has 1 error.",
    });
  });

  it("maps 422 DOCUMENT_REFUSED to a refusal with the message and no issues", async () => {
    const fetchMock = fakeFetch(422, {
      code: "DOCUMENT_REFUSED",
      message: "The file is not valid JSON.",
      correlationId: "c-2",
      reason: "INVALID_JSON",
    });
    const result = await requestSql(model(), {
      client: createSchemaEngineClient(fetchMock as unknown as typeof fetch),
    });
    expect(result).toEqual({ kind: "refused", issues: [], message: "The file is not valid JSON." });
  });
});

describe("requestSql when export is unavailable (US3, T064)", () => {
  afterEach(() => vi.useRealTimers());

  const run = (fetchMock: ReturnType<typeof vi.fn>) =>
    requestSql(model(), {
      client: createSchemaEngineClient(fetchMock as unknown as typeof fetch),
      newRequestId: () => "corr-unavailable",
    });

  it("a network error is unavailable", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await run(fetchMock)).toEqual({
      kind: "unavailable",
      correlationId: "corr-unavailable",
    });
  });

  it.each([
    [401, { code: "UNAUTHENTICATED", message: "m", correlationId: "c" }],
    [413, { code: "DOCUMENT_TOO_LARGE", message: "m", correlationId: "c" }],
    [429, { code: "RATE_LIMITED", message: "m", correlationId: "c" }],
    [500, { code: "INTERNAL_ERROR", message: "m", correlationId: "c" }],
    [502, "Bad Gateway"],
    [503, { code: "ENGINE_UNAVAILABLE", message: "m", correlationId: "c" }],
    [504, { code: "ENGINE_TIMEOUT", message: "m", correlationId: "c" }],
  ])("HTTP %i is unavailable", async (status, body) => {
    expect((await run(fakeFetch(status, body))).kind).toBe("unavailable");
  });

  it.each([
    ["no warnings array", { sql: "BEGIN;" }],
    ["sql is not a string", { sql: 1, warnings: [] }],
    ["a warning without a code", { sql: "x", warnings: [{ message: "m" }] }],
    ["not JSON", "<html>proxy error</html>"],
    ["422 with an unknown code", { code: "SOMETHING_ELSE", message: "m", correlationId: "c" }],
  ])(
    "an unexpected response (%s) is unavailable and logged with its correlation ID",
    async (_label, body) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const status = _label.startsWith("422") ? 422 : 200;
      expect((await run(fakeFetch(status, body))).kind).toBe("unavailable");
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("unexpected response"),
        expect.objectContaining({ correlationId: "corr-unavailable", status }),
      );
    },
  );

  it("gives up after 8 seconds", async () => {
    vi.useFakeTimers();
    let aborted = false;
    const fetchMock = vi.fn(
      (request: Request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("aborted", "AbortError"));
          });
        }),
    );
    const pending = run(fetchMock);
    await vi.advanceTimersByTimeAsync(7_999);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ kind: "unavailable", correlationId: "corr-unavailable" });
    expect(aborted).toBe(true);
  });
});

describe("sqlFileName", () => {
  it.each([
    [null, "schema.sql"],
    ["shop.schemaforge.json", "shop.sql"],
    ["shop.json", "shop.sql"],
    ["My Model.SchemaForge.JSON", "My Model.sql"],
    ["model", "model.sql"],
    ["archive.v2.json", "archive.v2.sql"],
  ])("%s → %s", (fileName, expected) => {
    expect(sqlFileName({ kind: "local", fileName })).toBe(expected);
  });
  it("uses the server project's name, sanitized", () => {
    expect(sqlFileName({ kind: "server", projectName: "Shop: Orders/2026 " })).toBe(
      "Shop Orders2026.sql",
    );
  });
});
