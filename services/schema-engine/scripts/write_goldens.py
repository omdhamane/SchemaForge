"""Writes missing golden SQL files (T045). Existing goldens are never overwritten silently.

Usage (from services/schema-engine):
    uv run python scripts/write_goldens.py                 write goldens that don't exist yet
    uv run python scripts/write_goldens.py --update NAME   rewrite one golden, e.g. valid/minimal

Every written file must be reviewed by hand against
specs/003-schema-engine/contracts/sql-generation.md before it is committed.
"""

import argparse
import sys
from pathlib import Path

from schema_engine.document.parse import parse_document
from schema_engine.sqlgen.generate import generate_sql
from schema_engine.validation.engine import validate

ROOT = Path(__file__).resolve().parents[3]
FX = ROOT / "packages" / "contracts" / "fixtures" / "canonical-schema" / "v1"
GOLDEN = ROOT / "packages" / "contracts" / "fixtures" / "sql" / "v1"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--update", metavar="GROUP/NAME", action="append", default=[])
    args = parser.parse_args()
    updates = {u.removesuffix(".json").removesuffix(".sql") for u in args.update}

    written = 0
    for group in ("valid", "semantic", "perf"):
        for source in sorted((FX / group).glob("*.json")):
            if source.name.endswith(".expected.json"):
                continue
            model = parse_document(source.read_bytes())
            if any(i.severity == "error" for i in validate(model)):
                continue
            key = f"{group}/{source.stem}"
            target = GOLDEN / group / f"{source.stem}.sql"
            if target.exists() and key not in updates:
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(generate_sql(model).encode("utf-8"))
            print(f"wrote {target.relative_to(ROOT)}")
            written += 1
    unknown = updates - {
        f"{g}/{p.stem}" for g in ("valid", "semantic", "perf") for p in (FX / g).glob("*.json")
    }
    if unknown:
        print(f"unknown fixtures: {sorted(unknown)}", file=sys.stderr)
        return 1
    print(f"{written} file(s) written; review each against contracts/sql-generation.md")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
