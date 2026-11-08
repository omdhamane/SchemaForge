"""Data-type groups used by the rules (mirrors apps/web/src/domain/dataTypes.ts)."""

from schema_engine.model.canonical import DataType

LENGTH_TYPES = frozenset({DataType.char, DataType.varchar})
PRECISION_SCALE_TYPES = frozenset({DataType.numeric, DataType.decimal})
INTEGER_TYPES = frozenset({DataType.smallint, DataType.integer, DataType.bigint})
DATE_TIME_TYPES = frozenset(
    {DataType.date, DataType.time, DataType.timestamp, DataType.timestamptz}
)


def accepts_length(data_type: DataType) -> bool:
    return data_type in LENGTH_TYPES


def accepts_precision_scale(data_type: DataType) -> bool:
    return data_type in PRECISION_SCALE_TYPES


def is_integer_type(data_type: DataType) -> bool:
    return data_type in INTEGER_TYPES


def is_date_time_type(data_type: DataType) -> bool:
    return data_type in DATE_TIME_TYPES


def base_type_of(data_type: DataType) -> DataType:
    """`numeric` and `decimal` are the same PostgreSQL type (FK compatibility, SF-V062)."""
    return DataType.numeric if data_type == DataType.decimal else data_type
