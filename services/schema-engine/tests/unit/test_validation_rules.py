"""Rule boundaries the shared fixtures don't pin (T025).

The default-grammar cases are the same table as apps/web/tests/unit/domain/defaults.test.ts, so
both classifiers are held to identical expectations.
"""

import copy
import json
from typing import Any

import pytest

from schema_engine.document.parse import parse_document
from schema_engine.model.canonical import DataType
from schema_engine.validation.defaults import classify_default
from schema_engine.validation.engine import validate
from tests.conftest import FX

NUL = chr(0)


def _minimal() -> dict[str, Any]:
    data: dict[str, Any] = json.loads((FX / "valid" / "minimal.json").read_text(encoding="utf-8"))
    return data


def _issues(data: dict[str, Any]) -> list[str]:
    model = parse_document(json.dumps(data).encode("utf-8"))
    return sorted(f"{i.code} {i.target_kind}" for i in validate(model))


def _column(**overrides: Any) -> dict[str, Any]:
    column: dict[str, Any] = {
        "dataType": "text",
        "default": None,
        "id": "col_01JD3000000000000000000777",
        "identity": False,
        "length": None,
        "name": "extra",
        "nullable": True,
        "precision": None,
        "scale": None,
    }
    column.update(overrides)
    return column


def _with_column(**overrides: Any) -> dict[str, Any]:
    data = _minimal()
    data["schema"]["tables"][0]["columns"].append(_column(**overrides))
    return data


ALL_TYPES = list(DataType)
COMPATIBLE: dict[str, set[str]] = {
    "integer": {"smallint", "integer", "bigint", "numeric", "decimal", "real", "double precision"},
    "decimal": {"numeric", "decimal", "real", "double precision"},
    "string": {
        "char",
        "varchar",
        "text",
        "date",
        "time",
        "timestamp",
        "timestamptz",
        "interval",
        "uuid",
        "json",
        "jsonb",
        "bytea",
    },
    "boolean": {"boolean"},
    "now": {"date", "time", "timestamp", "timestamptz"},
    "uuid": {"uuid"},
}
SAMPLES: dict[str, list[str]] = {
    "integer": ["0", "42", "-7", "  12  "],
    "decimal": ["3.14", "-0.5", "1.5e3", "2E-4", "-1.25E+2", "1e5"],
    "string": ["''", "'abc'", "'it''s'", "'2024-01-01'", "  'x'  "],
    "boolean": ["true", "FALSE", "True"],
    "now": ["now()", "NOW()", "current_timestamp", "CURRENT_TIMESTAMP"],
    "uuid": ["gen_random_uuid()", "GEN_RANDOM_UUID()"],
}
NOT_ALLOWED = [
    "random()",
    "1::int",
    "a + b",
    "1 + 1",
    "abc",
    "'unterminated",
    "'a' || 'b'",
    "now ()",
    "now",
    "current_timestamp()",
    "gen_random_uuid",
    "+1",
    "1.",
    ".5",
    "0x1F",
    "'a''",
    "''''x",
    "",
    "   ",
    "(1)",
    "-",
    "true;",
    "nextval('seq')",
    # An interior newline is not trimmed away, so these stay not allowed in both engines. (A
    # final newline is trimmed first, so the final-`$` difference can't arise for defaults.)
    "1\n2",
    "'x'\n" + "x",
]


class TestDefaultGrammar:
    @pytest.mark.parametrize(
        ("form", "text"), [(form, text) for form, texts in SAMPLES.items() for text in texts]
    )
    def test_allowed_forms_and_type_compatibility(self, form: str, text: str) -> None:
        for data_type in ALL_TYPES:
            expected = "ok" if data_type.value in COMPATIBLE[form] else "typeMismatch"
            assert classify_default(text, data_type, True) == expected, (text, data_type)

    @pytest.mark.parametrize("text", ["NULL", "null", " Null "])
    def test_null_is_ok_on_nullable_and_a_mismatch_on_not_null(self, text: str) -> None:
        for data_type in ALL_TYPES:
            assert classify_default(text, data_type, True) == "ok"
        assert classify_default(text, DataType.text, False) == "typeMismatch"

    @pytest.mark.parametrize("text", NOT_ALLOWED)
    def test_not_allowed(self, text: str) -> None:
        assert classify_default(text, DataType.text, True) == "notAllowed"
        assert classify_default(text, DataType.integer, True) == "notAllowed"

    @pytest.mark.parametrize("data_type", [DataType.text, DataType.varchar, DataType.bytea])
    def test_nul_in_a_string_literal_is_not_allowed(self, data_type: DataType) -> None:
        assert classify_default(f"'a{NUL}b'", data_type, True) == "notAllowed"

    def test_other_control_characters_are_allowed_in_a_string_literal(self) -> None:
        assert classify_default(f"'a{chr(1)}b'", DataType.text, True) == "ok"

    def test_trims_only_ascii_whitespace(self) -> None:
        assert classify_default(chr(0xA0) + "1", DataType.integer, True) == "notAllowed"
        assert classify_default(" \t\r\n1\n", DataType.integer, True) == "ok"


class TestNameBoundaries:
    @pytest.mark.parametrize(("length", "codes"), [(63, []), (64, ["SF-V003 table"])])
    def test_v003_at_63_and_64_bytes(self, length: int, codes: list[str]) -> None:
        data = _minimal()
        data["schema"]["tables"][0]["name"] = "a" * length
        assert _issues(data) == codes

    def test_v003_counts_utf8_bytes(self) -> None:
        data = _minimal()
        data["schema"]["tables"][0]["name"] = chr(0xE9) * 32  # 64 bytes, 32 characters
        assert "SF-V003 table" in _issues(data)

    def test_v002_ignores_unnamed_constraints_but_flags_blank_names(self) -> None:
        data = _minimal()
        data["schema"]["tables"][0]["primaryKey"]["name"] = " \t "
        assert _issues(data) == ["SF-V002 primaryKey"]

    def test_bom_only_name_is_not_blank(self) -> None:
        data = _minimal()
        data["schema"]["tables"][0]["name"] = chr(0xFEFF)
        assert _issues(data) == ["SF-V004 table"]


class TestV004LetterCase:
    """SF-V004 ignores letter case (feature 009, ADR-0015); same cases as v004Case.test.ts."""

    @staticmethod
    def _v004(name: str) -> list[str]:
        data = _minimal()
        data["schema"]["tables"][0]["name"] = name
        model = parse_document(json.dumps(data).encode("utf-8"))
        return [i.message for i in validate(model) if i.code == "SF-V004"]

    @pytest.mark.parametrize("name", ["Customer", "firstName", "ORDER_LINE", "_Tmp$1"])
    def test_accepts_mixed_case(self, name: str) -> None:
        assert self._v004(name) == []

    @pytest.mark.parametrize("name", ["Order", "USER", "select"])
    def test_flags_reserved_words_in_any_case(self, name: str) -> None:
        assert self._v004(name) == [f'Table name "{name}" is a reserved word and must be quoted']

    @pytest.mark.parametrize("name", ["unit price", "2fa", "Café", "$amount", "price-eur"])
    def test_flags_special_characters(self, name: str) -> None:
        assert self._v004(name) == [
            f'Table name "{name}" needs quoting (use letters, digits, _)'
        ]


class TestColumnBoundaries:
    @pytest.mark.parametrize(
        ("precision", "scale", "codes"),
        [
            (10, 10, []),
            (10, 11, ["SF-V022 column"]),
            (None, 2, ["SF-V022 column"]),
            (10, None, []),
            (None, None, []),
        ],
    )
    def test_v022_scale_against_precision(
        self, precision: int | None, scale: int | None, codes: list[str]
    ) -> None:
        assert _issues(_with_column(dataType="numeric", precision=precision, scale=scale)) == codes

    def test_v021_not_v022_on_other_types(self) -> None:
        assert _issues(_with_column(dataType="integer", precision=5, scale=9)) == ["SF-V021 column"]

    def test_identity_rules_combine(self) -> None:
        codes = _issues(_with_column(dataType="text", identity=True, nullable=True, default="'x'"))
        assert codes == ["SF-V031 column", "SF-V032 column", "SF-V033 column"]


class TestIndexDuplicates:
    def test_v051_reports_only_the_higher_index_id(self) -> None:
        data = _minimal()
        table = data["schema"]["tables"][0]
        col = table["columns"][0]["id"]
        table["columns"].append(_column())
        extra = table["columns"][1]["id"]
        table["indexes"] = [
            {
                "columnIds": [extra],
                "id": "idx_01JD3000000000000000000002",
                "name": None,
                "unique": False,
            },
            {
                "columnIds": [extra],
                "id": "idx_01JD3000000000000000000001",
                "name": None,
                "unique": False,
            },
        ]
        model = parse_document(json.dumps(data).encode())
        issues = [(i.code, i.target_id) for i in validate(model)]
        assert issues == [("SF-V051", "idx_01JD3000000000000000000002")]
        assert col  # the PK column stays untouched


class TestGatingAndOrder:
    def test_dangling_fk_is_skipped_by_fk_rules(self) -> None:
        data = _minimal()
        table = data["schema"]["tables"][0]
        data["schema"]["foreignKeys"] = [
            {
                "childColumnIds": [table["columns"][0]["id"]],
                "childTableId": table["id"],
                "id": "fk_01JD3000000000000000000001",
                "name": "",
                "onDelete": "SET NULL",
                "onUpdate": "NO ACTION",
                "parentColumnIds": ["col_01JD3000000000000000000999"],
                "parentTableId": "tbl_01JD3000000000000000000999",
            }
        ]
        # Without gating: SF-V002 (blank name) would also be reported on the FK.
        assert _issues(data) == ["SF-V090 foreignKey"]

    def test_issues_are_ordered_like_the_editor(self) -> None:
        data = _minimal()
        second = copy.deepcopy(data["schema"]["tables"][0])
        second["id"] = "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F80"  # sorts before the first table's ID
        second["columns"][0]["id"] = "col_01JD3000000000000000000500"
        second["primaryKey"] = None
        second["name"] = "Second"
        data["schema"]["tables"][0]["name"] = "First"
        data["schema"]["tables"].append(second)
        model = parse_document(json.dumps(data).encode())
        order = [(i.severity, i.table_id, i.code) for i in validate(model)]
        assert order == sorted(order, key=lambda x: (x[0] != "error", x[1] or "", x[2]))
        assert order[0][1] == "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F80"
