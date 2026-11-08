"""Statement ordering (T038; FR-012 - FR-015, contracts/sql-generation.md section 3)."""

from typing import Any

from schema_engine.sqlgen.plan import build_plan
from tests.support import ModelBuilder


def _names(plan_tables: list[Any]) -> list[str]:
    return [t.name for t in plan_tables]


def test_parent_before_child_regardless_of_name_or_order() -> None:
    b = ModelBuilder()
    child = b.table("aaa_child", [b.column("id", nullable=False), b.column("p_id")])
    parent = b.table("zzz_parent")
    b.fk(child, [child["columns"][1]], parent, [parent["columns"][0]])
    plan = build_plan(b.build())
    assert _names(plan.tables) == ["zzz_parent", "aaa_child"]
    assert [f.id for f in plan.inline_fks[child["id"]]] == [b.fks[0]["id"]]
    assert plan.deferred_fks == []


def test_ties_break_by_lowercase_name_then_exact_name_then_id() -> None:
    b = ModelBuilder()
    for name, n in [("b", 2), ("B", 900), ("a", 5), ("C", 7), ("b", 50)]:
        b.table(name, table_id=b.new_id("tbl", n))
    plan = build_plan(b.build())
    assert [(t.name, t.id[-3:]) for t in plan.tables] == [
        ("a", "005"),
        ("B", "900"),
        ("b", "002"),  # same name: the lower ID first
        ("b", "050"),
        ("C", "007"),
    ]


def test_tie_break_compares_utf16_code_units() -> None:
    b = ModelBuilder()
    b.table(chr(0xFFFF))
    b.table(chr(0x1F600))  # surrogate pair D83D...: sorts first in JavaScript's order
    plan = build_plan(b.build())
    assert _names(plan.tables) == [chr(0x1F600), chr(0xFFFF)]


def test_self_reference_is_deferred() -> None:
    b = ModelBuilder()
    node = b.table("node", [b.column("id", nullable=False), b.column("parent_id")])
    b.fk(node, [node["columns"][1]], node, [node["columns"][0]])
    plan = build_plan(b.build())
    assert plan.inline_fks.get(node["id"], []) == []
    assert [f.id for f in plan.deferred_fks] == [b.fks[0]["id"]]


def test_every_fk_inside_a_cycle_is_deferred_in_ascending_id_order() -> None:
    b = ModelBuilder()
    x = b.table("x", [b.column("id", nullable=False), b.column("y_id")])
    y = b.table("y", [b.column("id", nullable=False), b.column("x_id"), b.column("x2_id")])
    z = b.table("z", [b.column("id", nullable=False), b.column("x_id")])
    b.fk(y, [y["columns"][2]], x, [x["columns"][0]], fk_id=b.new_id("fk", 300))
    b.fk(x, [x["columns"][1]], y, [y["columns"][0]], fk_id=b.new_id("fk", 100))
    b.fk(y, [y["columns"][1]], x, [x["columns"][0]], fk_id=b.new_id("fk", 200))
    b.fk(z, [z["columns"][1]], x, [x["columns"][0]], fk_id=b.new_id("fk", 50))  # not in a cycle
    plan = build_plan(b.build())
    assert [f.id[-3:] for f in plan.deferred_fks] == ["100", "200", "300"]
    assert [f.id[-3:] for f in plan.inline_fks[z["id"]]] == ["050"]
    assert _names(plan.tables) == ["x", "y", "z"]


def test_a_three_table_cycle_and_a_chain() -> None:
    b = ModelBuilder()
    p = b.table("p", [b.column("id", nullable=False), b.column("r_id")])
    q = b.table("q", [b.column("id", nullable=False), b.column("p_id")])
    r = b.table("r", [b.column("id", nullable=False), b.column("q_id")])
    a = b.table("a", [b.column("id", nullable=False), b.column("q_id")])
    b.fk(q, [q["columns"][1]], p, [p["columns"][0]])
    b.fk(r, [r["columns"][1]], q, [q["columns"][0]])
    b.fk(p, [p["columns"][1]], r, [r["columns"][0]])
    b.fk(a, [a["columns"][1]], q, [q["columns"][0]])
    plan = build_plan(b.build())
    assert len(plan.deferred_fks) == 3
    assert _names(plan.tables) == ["p", "q", "a", "r"]


def test_inline_fks_are_in_ascending_id_order() -> None:
    b = ModelBuilder()
    parent = b.table("parent")
    child = b.table("child", [b.column("id", nullable=False), b.column("a"), b.column("b")])
    b.fk(child, [child["columns"][2]], parent, [parent["columns"][0]], fk_id=b.new_id("fk", 20))
    b.fk(child, [child["columns"][1]], parent, [parent["columns"][0]], fk_id=b.new_id("fk", 10))
    plan = build_plan(b.build())
    assert [f.id[-2:] for f in plan.inline_fks[child["id"]]] == ["10", "20"]


def test_indexes_in_ascending_id_order() -> None:
    b = ModelBuilder()
    t = b.table("t", [b.column("id", nullable=False), b.column("a"), b.column("b")])
    for n, column in [(9, t["columns"][2]), (3, t["columns"][1])]:
        t["indexes"].append(
            {"columnIds": [column["id"]], "id": b.new_id("idx", n), "name": None, "unique": False}
        )
    plan = build_plan(b.build())
    assert [i.id[-1] for i in plan.indexes[t["id"]]] == ["3", "9"]


def test_empty_model_and_table_without_columns() -> None:
    assert build_plan(ModelBuilder().build()).tables == []
    b = ModelBuilder()
    b.table("empty", [], pk=False)
    assert _names(build_plan(b.build()).tables) == ["empty"]


def test_names_include_explicit_and_derived() -> None:
    b = ModelBuilder()
    t = b.table("customer")
    t["primaryKey"]["name"] = "pk_customer"
    t["indexes"].append(
        {"columnIds": [t["columns"][0]["id"]], "id": b.new_id("idx"), "name": None, "unique": True}
    )
    plan = build_plan(b.build())
    assert plan.names[t["primaryKey"]["id"]] == "pk_customer"
    assert plan.names[t["indexes"][0]["id"]] == "customer_id_idx"
