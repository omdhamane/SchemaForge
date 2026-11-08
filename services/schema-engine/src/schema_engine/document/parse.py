"""Accept or refuse a request body exactly as the editor opens a file (FR-031).

Mirrors `apps/web/src/domain/serialization/parse.ts` stage by stage
(`specs/003-schema-engine/contracts/document-parsing.md`). Python's defaults differ from
JavaScript's in several places; each is pinned here:

1. size           10 MiB, checked before anything else
2. UTF-8          strict; exactly one leading BOM is dropped (`utf-8-sig`), like TextDecoder
3. JSON           `NaN`/`Infinity` refused; `__proto__`, `constructor`, `prototype` dropped at
                  every depth; every number is a double, as in JavaScript (so a 400-digit integer
                  is Infinity and fails the schema, and 2^53 + 1 rounds)
4. Unicode        every key and string value must be well-formed (no lone surrogates)
5. envelope       a JSON object with a `formatVersion` key
6. version        exactly the number 1 (`True == 1` in Python, so booleans are excluded)
7. structure      the shared JSON Schema, with JavaScript's meaning of a pattern's final `$`

Stage 7 answers "valid?" with `jsonschema-rs` (Rust; about 30x faster on the 100-table model,
T084), whose regex `$` and number handling already match JavaScript. Only an invalid document goes
through the Python `jsonschema` validator, which stays the reference for the reported path and
message. A differential test requires both to agree on every shared fixture.
"""

import json
import math
import re
from collections.abc import Iterator
from functools import cache
from typing import Any, NoReturn

import jsonschema
import jsonschema_rs
from jsonschema import Draft202012Validator
from jsonschema.exceptions import ValidationError, best_match

from schema_engine.contracts import canonical_schema_path
from schema_engine.document.refusal import DocumentRefusal, RefusalReason
from schema_engine.model.canonical import Model

MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
SUPPORTED_FORMAT_VERSION = 1
_DANGEROUS_KEYS = frozenset({"__proto__", "constructor", "prototype"})


class DocumentRefusedError(Exception):
    """Raised when a body is not accepted as a model; carries the refusal."""

    def __init__(self, refusal: DocumentRefusal) -> None:
        super().__init__(refusal.message)
        self.refusal = refusal


def parse_document(body: bytes) -> Model:
    """Returns the typed model, or raises `DocumentRefusedError` at the first failing stage."""
    if len(body) > MAX_DOCUMENT_BYTES:
        _refuse(RefusalReason.TOO_LARGE, "The file is larger than 10 MB.")

    try:
        text = body.decode("utf-8-sig")
    except UnicodeDecodeError:
        _refuse(RefusalReason.INVALID_UTF8, "The file is not valid UTF-8 text.")

    try:
        data = json.loads(
            text,
            object_pairs_hook=_drop_dangerous_keys,
            parse_int=float,
            parse_constant=_reject_constant,
        )
    except (ValueError, RecursionError):
        # ValueError covers JSONDecodeError and the rejected constants. RecursionError: nesting
        # deeper than Python allows; the editor refuses such a document too, at a later stage
        # (it can't be a model), so only the reported stage differs.
        _refuse(RefusalReason.INVALID_JSON, "The file is not valid JSON.")

    if not _is_well_formed(data):
        _refuse(RefusalReason.INVALID_UNICODE, "The file contains invalid Unicode text.")

    if not isinstance(data, dict) or "formatVersion" not in data:
        _refuse(RefusalReason.NOT_A_MODEL, "This file is not a SchemaForge model.")

    version = data["formatVersion"]
    if not _is_number(version) or version != SUPPORTED_FORMAT_VERSION:
        _refuse(
            RefusalReason.UNSUPPORTED_FORMAT_VERSION,
            f"Unsupported format version {_js_stringify(version)}. "
            f"This editor opens version {SUPPORTED_FORMAT_VERSION} files.",
        )

    try:
        error = (
            None if _fast_validator().is_valid(data) else best_match(_validator().iter_errors(data))
        )
    except RecursionError:
        _refuse(
            RefusalReason.SCHEMA_VIOLATION,
            "This file is not a valid SchemaForge model: the file is nested too deeply.",
            "",
        )
    if error is not None:
        path = json_pointer(error.absolute_path)
        _refuse(
            RefusalReason.SCHEMA_VIOLATION,
            f"This file is not a valid SchemaForge model: {path or 'the file'} {error.message}.",
            path,
        )

    return Model.model_validate(_integral_floats_to_int(data))


def json_pointer(path: Iterator[str | int] | Any) -> str:
    """RFC 6901 JSON Pointer for a jsonschema error path ("" for the document root)."""
    return "".join("/" + str(part).replace("~", "~0").replace("/", "~1") for part in path)


def _refuse(reason: RefusalReason, message: str, path: str | None = None) -> NoReturn:
    raise DocumentRefusedError(DocumentRefusal(reason, message, path))


def _drop_dangerous_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    # Like the editor's JSON.parse reviver. Duplicate keys: the last one wins, as in JavaScript.
    return {key: value for key, value in pairs if key not in _DANGEROUS_KEYS}


def _reject_constant(name: str) -> NoReturn:
    raise ValueError(f"{name} is not valid JSON")


def _is_number(value: object) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _js_stringify(value: object) -> str:
    """`JSON.stringify` for the scalar values a `formatVersion` can hold."""
    if isinstance(value, float):
        if not math.isfinite(value):
            return "null"
        if value.is_integer() and abs(value) < 1e21:
            return str(int(value))
    return json.dumps(value, ensure_ascii=False)


def _walk(data: Any) -> Iterator[Any]:
    """Every value in a parsed JSON tree, iteratively (documents can be deeply nested)."""
    stack = [data]
    while stack:
        value = stack.pop()
        yield value
        if isinstance(value, dict):
            stack.extend(value.keys())
            stack.extend(value.values())
        elif isinstance(value, list):
            stack.extend(value)


def _is_well_formed(data: Any) -> bool:
    """True when no key or string value contains a lone surrogate (JavaScript `isWellFormed`)."""
    for value in _walk(data):
        if isinstance(value, str):
            try:
                value.encode("utf-8")
            except UnicodeEncodeError:
                return False
    return True


def _integral_floats_to_int(data: Any) -> Any:
    """Turns the integral doubles produced by `parse_int=float` back into ints.

    The schema has already accepted the document, so every number in an integer position is
    finite and integral; Pydantic then sees the same values the editor holds.
    """
    if isinstance(data, dict):
        return {key: _integral_floats_to_int(value) for key, value in data.items()}
    if isinstance(data, list):
        return [_integral_floats_to_int(value) for value in data]
    if isinstance(data, float) and data.is_integer():
        return int(data)
    return data


def _js_pattern(
    validator: Any, pattern: str, instance: Any, schema: Any
) -> Iterator[ValidationError]:
    """The `pattern` keyword with JavaScript's meaning of `$`.

    In Python `$` also matches just before a final newline, so `"tbl_...\\n"` would pass a
    pattern that JavaScript (and so the editor's Ajv validator) rejects. A test asserts every
    pattern in the schema is anchored `^...$` with no other `$`, the shape this supports.
    """
    if not validator.is_type(instance, "string"):
        return
    if _compiled_pattern(pattern).search(instance) is None:
        yield ValidationError(f"{instance!r} does not match {pattern!r}")


@cache
def _compiled_pattern(pattern: str) -> re.Pattern[str]:
    if pattern.endswith("$") and not pattern.endswith("\\$"):
        pattern = pattern[:-1] + r"\Z"
    return re.compile(pattern)


@cache
def _fast_validator() -> jsonschema_rs.Draft202012Validator:
    schema = json.loads(canonical_schema_path().read_text(encoding="utf-8"))
    return jsonschema_rs.Draft202012Validator(schema)


def schema_valid_fast(data: Any) -> bool:
    """Stage 7's fast answer (for the differential test)."""
    return bool(_fast_validator().is_valid(data))


def schema_valid_reference(data: Any) -> bool:
    """Stage 7's reference answer, the Python validator (for the differential test)."""
    return best_match(_validator().iter_errors(data)) is None


@cache
def _validator() -> Draft202012Validator:
    schema = json.loads(canonical_schema_path().read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    # types-jsonschema leaves `extend` untyped; the result is a Draft 2020-12 validator class.
    validator_class = jsonschema.validators.extend(  # type: ignore[no-untyped-call]
        Draft202012Validator, validators={"pattern": _js_pattern}
    )
    validator: Draft202012Validator = validator_class(schema)
    return validator
