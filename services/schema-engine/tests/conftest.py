"""Shared test paths. Fixtures are read from packages/contracts directly, never copied (FR-030)."""

import json
from pathlib import Path
from typing import Any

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
