/** OpenTelemetry in the gateway (T080; FR-055, FR-055a, SC-010). */
import { InMemorySpanExporter, type ReadableSpan } from "@opentelemetry/sdk-trace";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.js";
import { createTelemetry } from "../src/telemetry.js";
import { TOKEN_A, identityFile, startStubEngine, type StubEngine } from "./support/stubEngine.js";

const TRACE_ID = "0af7651916cd43dd8448eb211c80319c";
const TRACEPARENT = `00-${TRACE_ID}-b7ad6b7169203331-01`;
const MARKER = "MODEL-MARKER-91ab";

let engine: StubEngine;
let gateway: FastifyInstance | null = null;

beforeEach(async () => {
  engine = await startStubEngine();
});

afterEach(async () => {
  await gateway?.close();
  gateway = null;
  await engine.close();
});

function build(exporter: InMemorySpanExporter | FailingExporter) {
  gateway = buildServer({
    engineUrl: engine.url,
    identityFile: identityFile(TOKEN_A),
    logLevel: "silent",
    telemetry: createTelemetry({ spanExporter: exporter }),
  });
  return gateway;
}

const send = (app: FastifyInstance, headers: Record<string, string> = {}) =>
  app.inject({
    method: "POST",
    url: "/api/v1/generate-sql?debug=QUERY-SECRET",
    payload: JSON.stringify({ name: MARKER }),
    headers: { "content-type": "application/json", cookie: "c=COOKIE-SECRET", ...headers },
  });

const byKind = (spans: ReadableSpan[], kind: number) => spans.filter((s) => s.kind === kind);

describe("traces", () => {
  it("one server span per request, joined to the caller's trace, with the correlation ID", async () => {
    const exporter = new InMemorySpanExporter();
    await send(build(exporter), { "x-request-id": "trace-9", traceparent: TRACEPARENT });
    const spans = exporter.getFinishedSpans();
    const [server] = byKind(spans, 1); // SpanKind.SERVER
    expect(server).toBeDefined();
    expect(server!.spanContext().traceId).toBe(TRACE_ID);
    expect(server!.attributes["schemaforge.correlation_id"]).toBe("trace-9");
    expect(server!.attributes["url.path"]).toBe("/api/v1/generate-sql");
    expect(server!.attributes["http.response.status_code"]).toBe(200);
    expect(server!.resource.attributes["service.name"]).toBe("schemaforge-api-gateway");
  });

  it("a client span for the engine call, whose context the engine receives", async () => {
    const exporter = new InMemorySpanExporter();
    await send(build(exporter), { traceparent: TRACEPARENT });
    const [server] = byKind(exporter.getFinishedSpans(), 1);
    const [client] = byKind(exporter.getFinishedSpans(), 2); // SpanKind.CLIENT
    expect(client!.parentSpanContext?.spanId).toBe(server!.spanContext().spanId);
    const sent = engine.requests[0]!.headers.traceparent as string;
    expect(sent).toMatch(new RegExp(`^00-${TRACE_ID}-${client!.spanContext().spanId}-01$`));
  });

  it("starts a new trace when the caller sends none", async () => {
    const exporter = new InMemorySpanExporter();
    await send(build(exporter));
    const [server] = byKind(exporter.getFinishedSpans(), 1);
    expect(server!.spanContext().traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(engine.requests[0]!.headers.traceparent).toContain(server!.spanContext().traceId);
  });

  it("records no headers, query strings, bodies or credentials", async () => {
    const exporter = new InMemorySpanExporter();
    await send(build(exporter), { authorization: "Bearer CALLER-SECRET" });
    const everything = JSON.stringify(
      exporter.getFinishedSpans().map((s) => ({ name: s.name, attributes: s.attributes })),
    );
    for (const secret of [MARKER, "QUERY-SECRET", "COOKIE-SECRET", "CALLER-SECRET", TOKEN_A]) {
      expect(everything).not.toContain(secret);
    }
  });

  it("does not trace health checks", async () => {
    const exporter = new InMemorySpanExporter();
    const app = build(exporter);
    await app.inject({ method: "GET", url: "/health/live" });
    expect(exporter.getFinishedSpans()).toHaveLength(0);
  });
});

class FailingExporter extends InMemorySpanExporter {
  override export(): void {
    throw new Error("collector is down");
  }
}

describe("collector failures", () => {
  it("never fail a request", async () => {
    const app = build(new FailingExporter());
    for (let i = 0; i < 3; i++) expect((await send(app)).statusCode).toBe(200);
  });
});

describe("configuration", () => {
  it("exports nothing without OTEL_EXPORTER_OTLP_ENDPOINT", () => {
    expect(createTelemetry({ env: {} }).exporting).toBe(false);
    expect(
      createTelemetry({ env: { OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318" } }).exporting,
    ).toBe(true);
  });
});
