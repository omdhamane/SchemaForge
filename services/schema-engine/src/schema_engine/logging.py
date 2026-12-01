"""Structured JSON logs, one object per line (Constitution VII.2, FR-054).

Records carry `time`, `level`, `msg`, `service` and `correlationId`, plus request fields for the
access log. Never logged: request or response bodies, model contents, SQL, header values other
than the correlation ID, or the service credential.
"""

import json
import logging
import sys
from datetime import UTC, datetime
from typing import Any

from schema_engine.api.correlation import current_correlation_id

_EXTRA_FIELDS = ("method", "path", "status", "durationMs", "bodyBytes", "caller", "sqlImport")
_LEVELS = {
    "debug": logging.DEBUG,
    "info": logging.INFO,
    "warn": logging.WARNING,
    "error": logging.ERROR,
}


class JsonFormatter(logging.Formatter):
    def __init__(self, service: str) -> None:
        super().__init__()
        self._service = service

    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname.lower(),
            "msg": record.getMessage(),
            "service": self._service,
            "correlationId": getattr(record, "correlationId", None) or current_correlation_id(),
        }
        for field in _EXTRA_FIELDS:
            if hasattr(record, field):
                entry[field] = getattr(record, field)
        if record.exc_info:
            entry["error"] = self.formatException(record.exc_info)
        return json.dumps(entry, ensure_ascii=False)


def configure_logging(service: str, level: str) -> None:
    """Routes the engine's and Uvicorn's loggers to one JSON stream on stdout."""
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter(service))
    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(_LEVELS.get(level.lower(), logging.INFO))
    for name in ("uvicorn", "uvicorn.error"):
        logging.getLogger(name).handlers = []
        logging.getLogger(name).propagate = True
    # Uvicorn's own access log includes the query string; the engine writes its own instead.
    logging.getLogger("uvicorn.access").disabled = True
