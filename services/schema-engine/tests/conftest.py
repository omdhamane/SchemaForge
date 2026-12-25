"""Shared test paths. Fixtures are read from packages/contracts directly, never copied (FR-030)."""

import json
import os
from pathlib import Path
from typing import Any

import pytest

from schema_engine.sqlparse import pg_query

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTRACTS = REPO_ROOT / "packages" / "contracts"
FX = CONTRACTS / "fixtures" / "canonical-schema" / "v1"


def fixture_files(folder: str) -> list[str]:
    """Model fixture names in a folder, excluding `.expected.json` sidecars, sorted."""
    directory = FX / folder
    if not directory.is_dir():
        return []
    return sorted(
        p.name
        for p in directory.iterdir()
        if p.suffix == ".json" and not p.name.endswith(".expected.json")
    )


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    """Skips `pg_query` tests, with the reason, when libpg_query isn't there (feature 018).

    Windows has no shared libpg_query (its Makefile.msvc builds a static library only); these
    tests run in CI, where the engine job builds the library, or in WSL.
    """
    if pg_query.available():
        return
    if os.environ.get("SF_REQUIRE_PG_QUERY") == "1":  # CI: a missing library is a failure
        raise pytest.UsageError(
            f"libpg_query is required but not found at {pg_query.library_path()}"
        )
    skip = pytest.mark.skip(
        reason=f"libpg_query not found at {pg_query.library_path()} (set SF_PG_QUERY_LIB)"
    )
    for item in items:
        if "pg_query" in item.keywords:
            item.add_marker(skip)
