"""The engine never executes SQL and has no way to (T030, FR-022, Constitution IV.3)."""

import re
import tomllib

from tests.conftest import REPO_ROOT

LOCK = REPO_ROOT / "services" / "schema-engine" / "uv.lock"
FORBIDDEN = {
    "psycopg",
    "psycopg2",
    "psycopg2-binary",
    "psycopg-binary",
    "asyncpg",
    "pg8000",
    "sqlalchemy",
    "databases",
    "py-postgresql",
    "aiopg",
}


def test_lockfile_has_no_database_driver() -> None:
    packages = {
        p["name"].lower() for p in tomllib.loads(LOCK.read_text(encoding="utf-8"))["package"]
    }
    assert packages, "uv.lock lists no packages"
    assert packages.isdisjoint(FORBIDDEN), packages & FORBIDDEN


def test_source_imports_no_database_module() -> None:
    source = REPO_ROOT / "services" / "schema-engine" / "src"
    pattern = re.compile(
        r"^\s*(import|from)\s+(psycopg\w*|asyncpg|pg8000|sqlalchemy|sqlite3)\b", re.M
    )
    offenders = [
        str(p.relative_to(source))
        for p in source.rglob("*.py")
        if pattern.search(p.read_text(encoding="utf-8"))
    ]
    assert offenders == []
