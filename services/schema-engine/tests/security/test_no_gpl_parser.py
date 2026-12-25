"""No GPL-licensed SQL parser is part of the engine (feature 018, FR-012, ADR-0018)."""

import re
import tomllib

from tests.conftest import REPO_ROOT

ENGINE = REPO_ROOT / "services" / "schema-engine"
GPL_PARSERS = {"pglast", "pg-query", "pg_query", "psqlparse"}


def test_lockfile_has_no_gpl_parser() -> None:
    lock = tomllib.loads((ENGINE / "uv.lock").read_text(encoding="utf-8"))
    packages = {p["name"].lower() for p in lock["package"]}
    assert packages.isdisjoint(GPL_PARSERS), packages & GPL_PARSERS


def test_source_imports_no_gpl_parser() -> None:
    pattern = re.compile(r"^\s*(import|from)\s+(pglast|psqlparse|pg_query)\b", re.M)
    offenders = [
        str(p.relative_to(ENGINE))
        for p in (ENGINE / "src").rglob("*.py")
        if pattern.search(p.read_text(encoding="utf-8"))
    ]
    assert offenders == []


def test_the_parser_is_pinned_by_the_lock_file() -> None:
    lock = (ENGINE / "native" / "libpg_query.lock").read_text(encoding="utf-8")
    values = dict(
        line.split("=", 1) for line in lock.splitlines() if line and not line.startswith("#")
    )
    assert values["version"].startswith("17-")
    assert re.fullmatch(r"[0-9a-f]{64}", values["sha256"])
    assert values["url"].endswith(f"/{values['version']}.tar.gz")
    assert values["pg_version_num"] == "170007"
    dockerfile = (ENGINE / "Dockerfile").read_text(encoding="utf-8")
    assert "native/libpg_query.lock" in dockerfile
    assert "sha256sum -c" in dockerfile
