import { describe, expect, it, vi } from "vitest";
import { createSchemaEngineClient } from "../../../src/lib/api/client";

describe("schema engine client", () => {
  it("calls the same-origin relative path /api/v1/generate-sql", async () => {
    const fetchMock = vi.fn(
      async (_request: Request) =>
        new Response(JSON.stringify({ sql: "BEGIN;\nCOMMIT;\n", warnings: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    const client = createSchemaEngineClient(fetchMock as unknown as typeof fetch);
    const { data } = await client.POST("/api/v1/generate-sql", {
      // The body type is the generated canonical model; a cast keeps this test about routing.
      body: {} as never,
    });
    expect(data?.sql).toBe("BEGIN;\nCOMMIT;\n");
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    expect(new URL(request.url).pathname).toBe("/api/v1/generate-sql");
    expect(new URL(request.url).origin).toBe(window.location.origin);
    expect(request.method).toBe("POST");
  });
});
