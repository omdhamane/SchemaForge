"""Engine time for the 100-table / 1,000-column model (T084; SC-001 budget: 300 ms server time).

Measures what one generate-sql request does on the server: parse with the editor's rules,
validate, plan and render. Median of 5 runs, after one warm-up run (schema compilation, imports).
"""

import statistics
import time

from schema_engine.document.parse import parse_document
from schema_engine.sqlgen.plan import build_plan
from schema_engine.sqlgen.render import render
from schema_engine.validation.engine import validate
from tests.conftest import FX

BUDGET_SECONDS = 0.300


def _one_request(body: bytes) -> float:
    started = time.perf_counter()
    model = parse_document(body)
    issues = validate(model)
    assert not any(i.severity == "error" for i in issues)
    render(model, build_plan(model))
    return time.perf_counter() - started


def test_perf_fixture_is_generated_within_budget() -> None:
    body = (FX / "perf" / "large-100t-1000c.json").read_bytes()
    _one_request(body)  # warm-up
    timings = [_one_request(body) for _ in range(5)]
    median = statistics.median(timings)
    print(f"perf fixture: median {median * 1000:.0f} ms, runs {[round(t * 1000) for t in timings]}")
    assert median <= BUDGET_SECONDS
