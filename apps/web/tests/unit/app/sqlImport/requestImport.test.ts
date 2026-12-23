/**
 * T021 (feature 007; FR-054, FR-057, FR-058): the editor's import request sends raw text/plain and
 * classifies the answers; a document the editor wouldn't open is never shown.
 */
import { describe, expect, it, vi } from "vitest";
import { createSchemaEngineClient } from "@/lib/api/client";
import { requestImport } from "@/app/sqlImport/requestImport";
import { serialize } from "@/domain/serialization/serialize";
import { startModel } from "../../../support/historySteps";

const summary = {
  tables: 2, columns: 3, primaryKeys: 2, uniqueConstraints: 0, indexes: 0, relationships: 0,
  statements: 2, skipped: 0, changed: 0, errors: 0,
}; // prettier-ignore

function respond(status: number, body: unknown) {
  const fetchImpl = vi.fn(async (request: Request) => {
    void request;
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  });
  return { fetchImpl, client: createSchemaEngineClient(fetchImpl as unknown as typeof fetch) };
}

describe("requestImport", () => {
  it("sends the script as raw text/plain with a request ID", async () => {
    const document = JSON.parse(serialize(startModel())) as unknown;
    const { fetchImpl, client } = respond(200, { document, summary, report: [] });
    const result = await requestImport("CREATE TABLE t ();", { client, newRequestId: () => "r-1" });
    expect(result.kind).toBe("ready");
    const request = fetchImpl.mock.calls[0]![0];
    expect(request.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(request.headers.get("x-request-id")).toBe("r-1");
    expect(await request.text()).toBe("CREATE TABLE t ();");
  });

  it("sends the chosen dialect (auto by default) and returns the one used (feature 012)", async () => {
    const document = JSON.parse(serialize(startModel())) as unknown;
    const auto = respond(200, { document, summary, report: [], dialect: "sqlserver" });
    const read = await requestImport("CREATE TABLE [t] ([id] int)", { client: auto.client });
    expect(new URL(auto.fetchImpl.mock.calls[0]![0].url).searchParams.get("dialect")).toBe("auto");
    expect(read.kind === "ready" && read.readAs).toBe("sqlserver");
    const chosen = respond(200, { document, summary, report: [], dialect: "postgresql" });
    const pg = await requestImport("x", { client: chosen.client, dialect: "postgresql" });
    expect(new URL(chosen.fetchImpl.mock.calls[0]![0].url).searchParams.get("dialect")).toBe(
      "postgresql",
    );
    expect(pg.kind === "ready" && pg.readAs).toBe("postgresql");
  });

  it.each([
    [413, "REQUEST_TOO_LARGE", "The script is larger than 1 MB."],
    [422, "SQL_REFUSED", "The script has more than 10,000 statements."],
    [504, "IMPORT_TIMEOUT", "Reading the script took too long."],
  ])("shows the engine's %s %s message", async (status, code, message) => {
    const { client } = respond(status, { code, message, correlationId: "c" });
    expect(await requestImport("x", { client })).toEqual({ kind: "refused", message });
  });

  it.each([
    [429, "RATE_LIMITED"],
    [503, "ENGINE_UNAVAILABLE"],
    [504, "ENGINE_TIMEOUT"],
  ])("treats %s %s as temporarily unavailable", async (status, code) => {
    const { client } = respond(status, { code, message: "x", correlationId: "c" });
    expect((await requestImport("x", { client, newRequestId: () => "c" })).kind).toBe(
      "unavailable",
    );
  });

  it("refuses to show a document the editor wouldn't open", async () => {
    const { client } = respond(200, { document: { formatVersion: 9 }, summary, report: [] });
    expect((await requestImport("x", { client })).kind).toBe("unavailable");
  });

  it("returns the INSERT rows as read, and refuses a malformed list (feature 014)", async () => {
    const document = JSON.parse(serialize(startModel())) as unknown;
    const inserts = [
      {
        table: "customer",
        line: 3,
        column: 1,
        columns: ["id", "name"],
        rows: [
          { line: 3, values: ["1", null] },
          { line: 4, values: ["2", { default: true }] },
        ],
      },
    ];
    const ok = respond(200, { document, summary: { ...summary, rows: 2 }, report: [], inserts });
    const read = await requestImport("x", { client: ok.client });
    expect(read.kind === "ready" && read.inserts).toEqual(inserts);
    const old = respond(200, { document, summary, report: [] });
    const older = await requestImport("x", { client: old.client });
    expect(older.kind === "ready" && older.inserts).toEqual([]);
    const bad = respond(200, { document, summary, report: [], inserts: [{ table: "t", line: 1 }] });
    expect((await requestImport("x", { client: bad.client })).kind).toBe("unavailable");
  });
});
