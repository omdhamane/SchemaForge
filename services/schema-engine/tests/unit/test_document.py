"""Each document parsing stage, in order (T016; contracts/document-parsing.md).

Non-ASCII text and JSON escape sequences are built with chr() so this file stays ASCII-only.
"""

import json
import re
from typing import Any

import pytest

from schema_engine.document.parse import (
    MAX_DOCUMENT_BYTES,
    DocumentRefusedError,
    json_pointer,
    parse_document,
)
from schema_engine.document.refusal import RefusalReason
from tests.conftest import CONTRACTS, FX

BACKSLASH = chr(92)
BOM = chr(0xFEFF)


def minimal() -> dict[str, Any]:
    data: dict[str, Any] = json.loads((FX / "valid" / "minimal.json").read_text(encoding="utf-8"))
    return data


def encode(data: object) -> bytes:
    return json.dumps(data).encode("utf-8")


def refusal(body: bytes) -> DocumentRefusedError:
    with pytest.raises(DocumentRefusedError) as caught:
        parse_document(body)
    return caught.value


class TestStage1Size:
    def test_limit_is_10_mib(self) -> None:
        assert MAX_DOCUMENT_BYTES == 10 * 1024 * 1024

    def test_refuses_one_byte_over_before_decoding(self) -> None:
        # Invalid UTF-8 as well, so the size check must come first.
        error = refusal(bytes([0xFF]) * (MAX_DOCUMENT_BYTES + 1))
        assert error.refusal.reason == RefusalReason.TOO_LARGE
        assert error.refusal.message == "The file is larger than 10 MB."

    def test_accepts_a_document_padded_to_exactly_the_limit(self) -> None:
        body = encode(minimal())
        padded = body + b" " * (MAX_DOCUMENT_BYTES - len(body))
        assert len(padded) == MAX_DOCUMENT_BYTES
        parse_document(padded)


class TestStage2Utf8:
    def test_refuses_invalid_utf8(self) -> None:
        body = b'{"formatVersion": 1, "x": "' + bytes([0xC3, 0x28]) + b'"}'
        error = refusal(body)
        assert error.refusal.reason == RefusalReason.INVALID_UTF8
        assert error.refusal.message == "The file is not valid UTF-8 text."

    def test_refuses_encoded_surrogates_as_invalid_utf8(self) -> None:
        # CESU-style bytes for U+D800 are not valid UTF-8 (TextDecoder's fatal mode agrees).
        body = b'{"a": "' + bytes([0xED, 0xA0, 0x80]) + b'"}'
        assert refusal(body).refusal.reason == RefusalReason.INVALID_UTF8

    def test_accepts_one_leading_bom(self) -> None:
        parse_document(BOM.encode("utf-8") + encode(minimal()))

    def test_a_second_bom_is_invalid_json(self) -> None:
        body = (BOM + BOM).encode("utf-8") + encode(minimal())
        assert refusal(body).refusal.reason == RefusalReason.INVALID_JSON


class TestStage3Json:
    @pytest.mark.parametrize("body", [b"", b"{ not json", b"{}garbage", b"{'a': 1}"])
    def test_refuses_malformed_json(self, body: bytes) -> None:
        error = refusal(body)
        assert error.refusal.reason == RefusalReason.INVALID_JSON
        assert error.refusal.message == "The file is not valid JSON."

    @pytest.mark.parametrize("literal", ["NaN", "Infinity", "-Infinity"])
    def test_refuses_non_json_number_literals(self, literal: str) -> None:
        text = json.dumps(minimal()).replace('"x": 96', f'"x": {literal}')
        assert literal in text
        assert refusal(text.encode()).refusal.reason == RefusalReason.INVALID_JSON

    def test_refuses_deep_nesting_without_crashing(self) -> None:
        # Deeper than Python's recursion limit. The editor refuses this too (the document is not
        # a model); the engine must refuse it as well and never fail with a 500.
        with pytest.raises(DocumentRefusedError):
            parse_document(b"[" * 100_000 + b"]" * 100_000)

    def test_refuses_deep_nesting_inside_a_model_without_crashing(self) -> None:
        text = json.dumps(minimal()).replace('"x": 96', '"x": ' + "[" * 5_000 + "]" * 5_000)
        with pytest.raises(DocumentRefusedError):
            parse_document(text.encode())

    @pytest.mark.parametrize("key", ["__proto__", "constructor", "prototype"])
    def test_drops_dangerous_keys_at_every_depth_before_the_schema_check(self, key: str) -> None:
        data = minimal()
        data[key] = {"polluted": True}
        data["schema"]["tables"][0][key] = 1
        data["layout"]["viewport"][key] = []
        # Without the drop, additionalProperties: false would reject the document.
        model = parse_document(encode(data))
        assert model.schema_.tables[0].name == "customer"

    def test_last_duplicate_key_wins(self) -> None:
        text = json.dumps(minimal()).replace(
            '"name": "customer"', '"name": "a", "name": "customer"'
        )
        assert parse_document(text.encode()).schema_.tables[0].name == "customer"


class TestStage4Unicode:
    @staticmethod
    def _with_escape(where: str) -> bytes:
        escape = BACKSLASH + "udc00"
        text = json.dumps(minimal())
        if where == "value":
            text = text.replace('"customer"', f'"cust{escape}omer"')
        else:
            text = text.replace('"layout": {', f'"layout": {{"bad{escape}key": 1, ')
        assert escape in text
        return text.encode()

    @pytest.mark.parametrize("where", ["value", "key"])
    def test_refuses_lone_surrogates_in_values_and_keys(self, where: str) -> None:
        error = refusal(self._with_escape(where))
        assert error.refusal.reason == RefusalReason.INVALID_UNICODE
        assert error.refusal.message == "The file contains invalid Unicode text."

    def test_accepts_paired_surrogate_escapes(self) -> None:
        pair = BACKSLASH + "ud83d" + BACKSLASH + "ude00"
        text = json.dumps(minimal()).replace('"customer"', f'"c{pair}"')
        assert parse_document(text.encode()).schema_.tables[0].name == "c" + chr(0x1F600)


class TestStage5Envelope:
    @pytest.mark.parametrize(
        "body", [b"[]", b"1", b'"model"', b"null", b'{"dialect": "postgresql"}']
    )
    def test_refuses_non_models(self, body: bytes) -> None:
        error = refusal(body)
        assert error.refusal.reason == RefusalReason.NOT_A_MODEL
        assert error.refusal.message == "This file is not a SchemaForge model."


class TestStage6Version:
    @pytest.mark.parametrize(
        ("value", "shown"),
        [(2, "2"), (True, "true"), ("1", '"1"'), (0, "0"), (None, "null"), (1.5, "1.5")],
    )
    def test_refuses_other_versions(self, value: object, shown: str) -> None:
        data = minimal()
        data["formatVersion"] = value
        error = refusal(encode(data))
        assert error.refusal.reason == RefusalReason.UNSUPPORTED_FORMAT_VERSION
        assert error.refusal.message == (
            f"Unsupported format version {shown}. This editor opens version 1 files."
        )

    def test_accepts_integral_float_one(self) -> None:
        text = json.dumps(minimal()).replace('"formatVersion": 1', '"formatVersion": 1.0')
        parse_document(text.encode())


class TestStage7Schema:
    def test_refuses_schema_violations_with_a_json_pointer(self) -> None:
        data = minimal()
        data["schema"]["tables"][0]["columns"][0]["dataType"] = "money"
        error = refusal(encode(data))
        assert error.refusal.reason == RefusalReason.SCHEMA_VIOLATION
        assert error.refusal.path == "/schema/tables/0/columns/0/dataType"
        assert error.refusal.message.startswith("This file is not a valid SchemaForge model: ")

    def test_root_level_violation_has_an_empty_pointer(self) -> None:
        data = minimal()
        data["extra"] = 1
        assert refusal(encode(data)).refusal.path == ""

    def test_pointer_escapes_slash_and_tilde(self) -> None:
        assert json_pointer(["layout", "a/b~c", 0]) == "/layout/a~1b~0c/0"
        assert json_pointer([]) == ""

    def test_patterns_end_anchor_matches_javascript(self) -> None:
        # Python's `$` also matches before a final newline; JavaScript's does not.
        data = minimal()
        data["schema"]["tables"][0]["id"] += "\n"
        assert refusal(encode(data)).refusal.reason == RefusalReason.SCHEMA_VIOLATION

    def test_every_schema_pattern_has_the_supported_shape(self) -> None:
        # The JavaScript-compatible pattern check supports patterns anchored with ^...$ that use
        # no other `$`. Fail loudly if the schema ever gains a pattern outside that shape.
        schema_text = (
            CONTRACTS / "canonical-schema" / "v1" / "canonical-schema.v1.json"
        ).read_text(encoding="utf-8")
        patterns = re.findall(r'"pattern": "([^"]*)"', schema_text)
        assert patterns
        for pattern in patterns:
            assert re.fullmatch(r"\^[^$]*\$", pattern), pattern

    def test_numbers_follow_javascript_doubles(self) -> None:
        # 1e400 and a 400-digit integer are Infinity in JavaScript, so not integers.
        text = json.dumps(minimal()).replace('"x": 96', '"x": 1' + "0" * 400)
        assert refusal(text.encode()).refusal.reason == RefusalReason.SCHEMA_VIOLATION
        # Beyond 2^53 JavaScript rounds; the value is still an integer, so it is accepted.
        text = json.dumps(minimal()).replace('"x": 96', '"x": 9007199254740993')
        assert parse_document(text.encode()).layout.tables["tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E"].x == (
            9007199254740992
        )

    def test_returns_typed_frozen_models(self) -> None:
        model = parse_document((FX / "valid" / "junction-table.json").read_bytes())
        assert model.formatVersion == 1
        with pytest.raises(ValueError, match="frozen"):
            model.schema_.tables[0].name = "x"
