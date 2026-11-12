"""OpenTelemetry in the engine (T079; FR-055, FR-055a, SC-010)."""

import json
from collections.abc import Sequence
from pathlib import Path

from fastapi.testclient import TestClient
from opentelemetry.sdk.trace import ReadableSpan
from opentelemetry.sdk.trace.export import SpanExporter, SpanExportResult
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from schema_engine.api.app import Settings, create_app
from tests.conftest import FX

MARKER = "MODEL-MARKER-4c2e"


def _client(tmp_path: Path, exporter: SpanExporter) -> tuple[TestClient, str]:
    token_file = tmp_path / "token"
    app = create_app(Settings(identity_file=token_file, span_exporter=exporter))
    client = TestClient(app)
    client.__enter__()
    return client, (token_file.parent / "gateway" / token_file.name).read_text(encoding="ascii")


def _model_with_marker() -> bytes:
    data = json.loads((FX / "valid" / "minimal.json").read_text(encoding="utf-8"))
    data["schema"]["tables"][0]["name"] = MARKER.lower().replace("-", "_")
    return json.dumps(data).encode()


def test_server_span_carries_the_correlation_id_and_no_payload(tmp_path: Path) -> None:
    exporter = InMemorySpanExporter()
    client, token = _client(tmp_path, exporter)
    traceparent = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"
    response = client.post(
        "/api/v1/generate-sql",
        content=_model_with_marker(),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
            "X-Request-ID": "trace-1",
            "traceparent": traceparent,
        },
    )
    client.__exit__(None, None, None)
    assert response.status_code == 200
    spans = exporter.get_finished_spans()
    server = [s for s in spans if s.kind.name == "SERVER"]
    assert len(server) == 1
    span = server[0]
    attributes = dict(span.attributes or {})
    assert attributes["schemaforge.correlation_id"] == "trace-1"
    # Joined to the caller's trace (W3C trace context from the gateway).
    assert format(span.context.trace_id, "032x") == "0af7651916cd43dd8448eb211c80319c"
    assert span.resource.attributes["service.name"] == "schemaforge-schema-engine"
    everything = json.dumps([{k: str(v) for k, v in (s.attributes or {}).items()} for s in spans])
    for secret in [MARKER.lower().replace("-", "_"), token, "CREATE TABLE", "authorization"]:
        assert secret not in everything


class FailingExporter(SpanExporter):
    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        raise ConnectionError("collector is down")

    def shutdown(self) -> None:
        return None


def test_an_exporter_failure_does_not_fail_requests(tmp_path: Path) -> None:
    client, token = _client(tmp_path, FailingExporter())
    for _ in range(3):
        response = client.post(
            "/api/v1/validate",
            content=(FX / "valid" / "minimal.json").read_bytes(),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
        )
        assert response.status_code == 200
    client.__exit__(None, None, None)


def test_no_export_is_configured_without_an_endpoint(tmp_path: Path, monkeypatch: object) -> None:
    from schema_engine.telemetry import exporter_from_environment

    assert exporter_from_environment({}) is None
    assert (
        exporter_from_environment({"OTEL_EXPORTER_OTLP_ENDPOINT": "http://collector:4318"})
        is not None
    )
