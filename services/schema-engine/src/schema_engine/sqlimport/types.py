"""PostgreSQL type names → the model's 20 types (FR-014; contracts/supported-subset.md §3).

`map_type` returns the canonical type, its modifiers, whether the column becomes an identity
column (`serial` family) and the report notes for what was changed. Anything the model doesn't
have becomes `text` (clarification 2026-11-24).
"""

from dataclasses import dataclass, field

from schema_engine.model.canonical import DataType

_SIMPLE: dict[tuple[str, ...], DataType] = {
    ("smallint",): DataType.smallint,
    ("int2",): DataType.smallint,
    ("integer",): DataType.integer,
    ("int",): DataType.integer,
    ("int4",): DataType.integer,
    ("bigint",): DataType.bigint,
    ("int8",): DataType.bigint,
    ("real",): DataType.real,
    ("float4",): DataType.real,
    ("double", "precision"): DataType.double_precision,
    ("float8",): DataType.double_precision,
    ("boolean",): DataType.boolean,
    ("bool",): DataType.boolean,
    ("text",): DataType.text,
    ("date",): DataType.date,
    ("uuid",): DataType.uuid,
    ("json",): DataType.json,
    ("jsonb",): DataType.jsonb,
    ("bytea",): DataType.bytea,
}
_SERIAL: dict[str, DataType] = {
    "smallserial": DataType.smallint,
    "serial2": DataType.smallint,
    "serial": DataType.integer,
    "serial4": DataType.integer,
    "bigserial": DataType.bigint,
    "serial8": DataType.bigint,
}
_LENGTH: dict[tuple[str, ...], DataType] = {
    ("char",): DataType.char,
    ("character",): DataType.char,
    ("varchar",): DataType.varchar,
    ("character", "varying"): DataType.varchar,
}
_PRECISION: dict[tuple[str, ...], DataType] = {
    ("numeric",): DataType.numeric,
    ("decimal",): DataType.decimal,
    ("dec",): DataType.decimal,
}
_TIMES: dict[tuple[str, ...], DataType] = {
    ("time",): DataType.time,
    ("time", "without", "time", "zone"): DataType.time,
    ("timestamp",): DataType.timestamp,
    ("timestamp", "without", "time", "zone"): DataType.timestamp,
    ("timestamptz",): DataType.timestamptz,
    ("timestamp", "with", "time", "zone"): DataType.timestamptz,
}
_MAX_LENGTH = 10_485_760


@dataclass(frozen=True, slots=True)
class TypeSpec:
    """A column type as written: lowercase words, numeric arguments, `[]` suffix, source text."""

    words: tuple[str, ...]
    args: tuple[str, ...]
    array: bool
    raw: str


@dataclass(slots=True)
class Mapped:
    data_type: DataType
    length: int | None = None
    precision: int | None = None
    scale: int | None = None
    serial: bool = False
    as_text: bool = False
    dropped_modifier: bool = False
    notes: list[str] = field(default_factory=list)


def _int(text: str) -> int | None:
    return int(text) if text.isdigit() else None


def map_type(spec: TypeSpec) -> Mapped:
    words, args = spec.words, spec.args
    if spec.array:
        return Mapped(DataType.text, as_text=True)
    if words in _SIMPLE and not args:
        return Mapped(_SIMPLE[words])
    if len(words) == 1 and words[0] in _SERIAL and not args:
        return Mapped(_SERIAL[words[0]], serial=True)
    if words in _LENGTH:
        data_type = _LENGTH[words]
        if not args:
            return Mapped(data_type)
        length = _int(args[0]) if len(args) == 1 else None
        if length is not None and 1 <= length <= _MAX_LENGTH:
            return Mapped(data_type, length=length)
        return Mapped(data_type, dropped_modifier=True)
    if words in _PRECISION:
        data_type = _PRECISION[words]
        if not args:
            return Mapped(data_type)
        values = [_int(a) for a in args]
        if len(values) <= 2 and all(v is not None for v in values):
            precision = values[0]
            scale = values[1] if len(values) == 2 else None
            if (
                precision is not None
                and 1 <= precision <= 1000
                and (scale is None or 0 <= scale <= 1000)
            ):
                return Mapped(data_type, precision=precision, scale=scale)
        return Mapped(data_type, dropped_modifier=True)
    if words == ("float",):
        if not args:
            return Mapped(DataType.double_precision)
        bits = _int(args[0]) if len(args) == 1 else None
        if bits is not None and 1 <= bits <= 24:
            return Mapped(DataType.real)
        if bits is not None and 25 <= bits <= 53:
            return Mapped(DataType.double_precision)
        return Mapped(DataType.text, as_text=True)
    # `time(3)`, `timestamp(3) with time zone`: the words without the precision.
    if words in _TIMES:
        return Mapped(_TIMES[words], dropped_modifier=bool(args))
    if words[:1] == ("interval",):
        return Mapped(DataType.interval, dropped_modifier=bool(args) or len(words) > 1)
    return Mapped(DataType.text, as_text=True)
