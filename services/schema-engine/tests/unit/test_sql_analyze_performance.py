"""The gate analyses ~100 KB queries in under 250 ms at p95 (feature 018, FR-013).

The queries are spike S1's three shapes: a wide select list, a 500+ arm UNION ALL chain (a
left-deep tree, which made a recursive walker quadratic) and a long IN list.
"""

import time

import pytest

from schema_engine.sqlworksheet.analyze import analyze_select
from tests.contract.sql_corpus import TABLES

pytestmark = pytest.mark.pg_query
P95_LIMIT_MS = 250


def _queries() -> dict[str, str]:
    cols = ", ".join(f"coalesce(u.name, 'value {i}') AS c{i}" for i in range(3000))
    parts: list[str] = []
    i = 0
    while sum(map(len, parts)) < 100_000:
        parts.append(
            f"SELECT o.id, u.name, sum(oi.qty) AS q{i} FROM orders o JOIN users u ON u.id = "
            f"o.user_id JOIN order_items oi ON oi.order_id = o.id WHERE o.total > {i} "
            "GROUP BY o.id, u.name"
        )
        i += 1
    return {
        "wide_select_list": f"SELECT {cols} FROM users u",
        "union_all_chain": " UNION ALL ".join(parts),
        "in_list": "SELECT * FROM users WHERE id IN ("
        + ", ".join(str(n) for n in range(20000))
        + ")",
    }


@pytest.mark.parametrize(("name", "sql"), list(_queries().items()))
def test_large_query_is_analysed_quickly(name: str, sql: str) -> None:
    assert 90_000 < len(sql.encode()) <= 130_000 or name == "wide_select_list"
    samples = []
    for _ in range(15):
        started = time.perf_counter()
        result = analyze_select(sql, TABLES)
        samples.append((time.perf_counter() - started) * 1000)
    assert result.allowed, [i.message for i in result.issues]
    samples.sort()
    assert samples[13] < P95_LIMIT_MS, samples


def test_deep_nesting_is_a_clean_refusal() -> None:
    result = analyze_select("SELECT " + "(" * 10000 + "1" + ")" * 10000, TABLES)
    assert not result.allowed
    assert result.issues[0].code == "syntax"
