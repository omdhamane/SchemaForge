"""OpenTelemetry traces and metrics for the engine (FR-055, FR-055a; ADR-0008).

Each request is a server span, joined to the caller's trace through the W3C `traceparent` header
the gateway sends, and tagged with `schemaforge.correlation_id`. Spans carry no headers, bodies,
model contents, SQL or credentials: the FastAPI instrumentation records headers only when
explicitly configured to, and the engine adds nothing else.

Export is OTLP/HTTP to `OTEL_EXPORTER_OTLP_ENDPOINT` (the local stack's collector). Without that
variable nothing is exported. A failing or stopped collector never fails a request: the batch
processor drops spans after its retry budget (SC-010).
"""

import os
from collections.abc import Mapping

from fastapi import FastAPI
from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SimpleSpanProcessor, SpanExporter

SERVICE_NAME = "schemaforge-schema-engine"
CORRELATION_ATTRIBUTE = "schemaforge.correlation_id"


def exporter_from_environment(env: Mapping[str, str] | None = None) -> SpanExporter | None:
    """An OTLP span exporter when an endpoint is configured, else None (no export)."""
    environment = os.environ if env is None else env
    if not environment.get("OTEL_EXPORTER_OTLP_ENDPOINT"):
        return None
    return OTLPSpanExporter()


def instrument(app: FastAPI, span_exporter: SpanExporter | None) -> None:
    """Instruments `app` with its own tracer (and, when exporting, meter) provider."""
    resource = Resource.create({"service.name": os.environ.get("OTEL_SERVICE_NAME", SERVICE_NAME)})
    tracer_provider = TracerProvider(resource=resource)
    meter_provider: MeterProvider | None = None
    if span_exporter is not None:
        if isinstance(span_exporter, OTLPSpanExporter):
            tracer_provider.add_span_processor(BatchSpanProcessor(span_exporter))
            meter_provider = MeterProvider(
                resource=resource,
                metric_readers=[PeriodicExportingMetricReader(OTLPMetricExporter())],
            )
        else:
            # Exporters passed in by tests export synchronously, so spans can be inspected.
            tracer_provider.add_span_processor(SimpleSpanProcessor(span_exporter))
    FastAPIInstrumentor.instrument_app(
        app,
        tracer_provider=tracer_provider,
        meter_provider=meter_provider,
        excluded_urls="/health/live,/health/ready",
    )
