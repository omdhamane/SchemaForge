/**
 * OpenTelemetry traces and metrics for the gateway (FR-055, FR-055a; ADR-0008).
 *
 * Spans are created explicitly rather than by auto-instrumentation: the gateway is an ES module,
 * which auto-instrumentation can only patch through Node loader hooks, and explicit spans keep
 * exact control over what is recorded. Per request:
 *   - a server span, joined to the caller's trace (W3C `traceparent` from the web container),
 *     tagged with `schemaforge.correlation_id`;
 *   - a client span around the engine call, whose context is sent to the engine.
 * Recorded: method, path without the query string, route, status, the correlation ID. Never
 * recorded: headers, query strings, bodies, model contents, SQL or credentials.
 *
 * Export is OTLP/HTTP to `OTEL_EXPORTER_OTLP_ENDPOINT`; without it nothing is exported. A failing
 * or stopped collector never fails a request (SC-010).
 */
import {
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
  type Span,
  type Tracer,
} from "@opentelemetry/api";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import {
  BatchSpanProcessor,
  SimpleSpanProcessor,
  TracerProvider,
  type SpanExporter,
  type SpanProcessor,
} from "@opentelemetry/sdk-trace";

export const SERVICE_NAME = "schemaforge-api-gateway";
export const CORRELATION_ATTRIBUTE = "schemaforge.correlation_id";

type Headers = Record<string, string | string[] | undefined>;

export interface ServerSpan {
  /** Starts the client span for the engine call; returns headers carrying its trace context. */
  /** A client span for one upstream call (the engine, or a feature 004 service). */
  startEngineCall(path: string, engineUrl: string, method?: string): EngineCall;
  end(status: number): void;
}

export interface EngineCall {
  headers: Record<string, string>;
  end(outcome: number | "timeout" | "unavailable"): void;
}

export interface Telemetry {
  /** True when spans and metrics are exported (an OTLP endpoint is configured). */
  exporting: boolean;
  startServerSpan(input: {
    method: string;
    path: string;
    route: string;
    headers: Headers;
    correlationId: string;
  }): ServerSpan;
  shutdown(): Promise<void>;
}

export interface TelemetryOptions {
  /** Exporter for tests (exported synchronously). Overrides the environment. */
  spanExporter?: SpanExporter;
  env?: Record<string, string | undefined>;
}

const propagator = new W3CTraceContextPropagator();
const headerGetter = {
  keys: (carrier: Headers) => Object.keys(carrier),
  get: (carrier: Headers, key: string) => carrier[key.toLowerCase()],
};
const headerSetter = {
  set: (carrier: Record<string, string>, key: string, value: string) => {
    carrier[key] = value;
  },
};

export function createTelemetry(options: TelemetryOptions = {}): Telemetry {
  const env = options.env ?? process.env;
  const endpointConfigured = Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT);
  const resource = resourceFromAttributes({
    "service.name": env.OTEL_SERVICE_NAME ?? SERVICE_NAME,
  });

  const processors: SpanProcessor[] = [];
  if (options.spanExporter)
    processors.push(new SimpleSpanProcessor({ exporter: options.spanExporter }));
  else if (endpointConfigured)
    processors.push(new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }));
  const provider = new TracerProvider({ resource, spanProcessors: processors });
  const tracer: Tracer = provider.getTracer(SERVICE_NAME);

  const meterProvider = endpointConfigured
    ? new MeterProvider({
        resource,
        readers: [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter() })],
      })
    : null;
  const duration = meterProvider
    ?.getMeter(SERVICE_NAME)
    .createHistogram("http.server.request.duration", { unit: "s" });

  const safeEnd = (span: Span) => {
    try {
      span.end();
    } catch {
      // A failing exporter must never fail a request.
    }
  };

  return {
    exporting: endpointConfigured,
    startServerSpan({ method, path, route, headers, correlationId }) {
      const parent = propagator.extract(ROOT_CONTEXT, headers, headerGetter);
      const started = performance.now();
      const span = tracer.startSpan(
        `${method} ${route}`,
        {
          kind: SpanKind.SERVER,
          attributes: {
            "http.request.method": method,
            "url.path": path,
            "http.route": route,
            [CORRELATION_ATTRIBUTE]: correlationId,
          },
        },
        parent,
      );
      const serverContext = trace.setSpan(parent, span);
      return {
        startEngineCall(enginePath, engineUrl, method = "POST") {
          const client = tracer.startSpan(
            `${method} ${enginePath}`,
            {
              kind: SpanKind.CLIENT,
              attributes: {
                "http.request.method": method,
                "server.address": new URL(engineUrl).hostname,
                "url.path": enginePath,
                [CORRELATION_ATTRIBUTE]: correlationId,
              },
            },
            serverContext,
          );
          const carrier: Record<string, string> = {};
          propagator.inject(trace.setSpan(serverContext, client), carrier, headerSetter);
          return {
            headers: carrier,
            end(outcome) {
              if (typeof outcome === "number") {
                client.setAttribute("http.response.status_code", outcome);
              } else {
                client.setAttribute("error.type", outcome);
                client.setStatus({ code: SpanStatusCode.ERROR });
              }
              safeEnd(client);
            },
          };
        },
        end(status) {
          span.setAttribute("http.response.status_code", status);
          if (status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
          safeEnd(span);
          duration?.record((performance.now() - started) / 1000, {
            "http.request.method": method,
            "http.route": route,
            "http.response.status_code": status,
          });
        },
      };
    },
    async shutdown() {
      await Promise.allSettled([provider.shutdown(), meterProvider?.shutdown()]);
    },
  };
}
