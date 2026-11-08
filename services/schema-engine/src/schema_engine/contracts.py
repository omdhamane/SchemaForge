"""Location of the shared contract files (canonical schema, reserved keywords).

The engine reads the same files as the editor, never copies of them (Constitution III.3). In the
repository they live in `packages/contracts`; the container image copies that folder and sets
`SF_CONTRACTS_DIR`.
"""

import os
from functools import cache
from pathlib import Path


@cache
def contracts_dir() -> Path:
    """Directory that contains `canonical-schema/` and `naming/`."""
    configured = os.environ.get("SF_CONTRACTS_DIR")
    if configured:
        return Path(configured)
    # src/schema_engine/contracts.py -> repository root is four levels up.
    return Path(__file__).resolve().parents[4] / "packages" / "contracts"


def canonical_schema_path() -> Path:
    return contracts_dir() / "canonical-schema" / "v1" / "canonical-schema.v1.json"


def reserved_keywords_path() -> Path:
    return contracts_dir() / "naming" / "postgresql-17-reserved-keywords.json"
