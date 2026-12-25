"""ctypes binding to libpg_query 17-6.2.5 (BSD-3-Clause; PostgreSQL 17.7 grammar), ADR-0018.

Only the parser and the scanner are bound (`pg_query_parse_opts`, `pg_query_scan` and their free
functions). Normalize, fingerprint, deparse and PL/pgSQL aren't: less native surface.

The interface matches what spike S1's `analyze_select` used from pglast, so the analyser is
unchanged:

- `parse_sql_json(sql)` returns libpg_query's JSON parse tree. Its `location` values are 0-based
  UTF-8 byte offsets.
- `ParseError(message, char_index)`: `char_index` is the 0-based character index of the error, or
  None. libpg_query's `cursorpos` is PostgreSQL's 1-based character position, 0 when unknown.
- `scan(sql)` returns tokens whose `start` and `end` are 0-based character offsets. The library
  reports bytes, and they are converted here.

The library is loaded from `SF_PG_QUERY_LIB` (default `/app/lib/libpg_query.so`) on first use. A
library that reports another grammar version than the lock file's is refused. ctypes releases the
GIL during a call, and libpg_query keeps its memory per thread, so threads parse in parallel. A C
call can't be interrupted; callers cap the input size instead.
"""

from __future__ import annotations

import ctypes
import json
import os
import threading
from dataclasses import dataclass
from typing import Final

from schema_engine.sqlparse.tokens import TOKEN_NAMES

DEFAULT_LIBRARY: Final = "/app/lib/libpg_query.so"
PG_VERSION_NUM: Final = 170007
_PARSE_DEFAULT: Final = 0
_KEYWORD_KINDS: Final = (
    "NO_KEYWORD",
    "UNRESERVED_KEYWORD",
    "COL_NAME_KEYWORD",
    "TYPE_FUNC_NAME_KEYWORD",
    "RESERVED_KEYWORD",
)


class ParseError(Exception):
    """A syntax error: `args == (message, char_index | None)`."""

    def __init__(self, message: str, location: int | None) -> None:
        super().__init__(message, location)
        self.message = message
        self.location = location


class LibraryUnavailableError(RuntimeError):
    """libpg_query couldn't be loaded, or it is another version than the binding expects."""


@dataclass(frozen=True)
class Token:
    start: int  # 0-based character offset
    end: int  # 0-based character offset, exclusive
    name: str  # the `Token` enum name, e.g. "SELECT", "DELETE_P", "ASCII_59"
    kind: str  # the `KeywordKind` enum name, e.g. "RESERVED_KEYWORD"


class _Error(ctypes.Structure):
    _fields_ = (
        ("message", ctypes.c_char_p),
        ("funcname", ctypes.c_char_p),
        ("filename", ctypes.c_char_p),
        ("lineno", ctypes.c_int),
        ("cursorpos", ctypes.c_int),
        ("context", ctypes.c_char_p),
    )


class _ParseResult(ctypes.Structure):
    _fields_ = (
        ("parse_tree", ctypes.c_void_p),
        ("stderr_buffer", ctypes.c_void_p),
        ("error", ctypes.POINTER(_Error)),
    )


class _Protobuf(ctypes.Structure):
    _fields_ = (("len", ctypes.c_size_t), ("data", ctypes.c_void_p))


class _ScanResult(ctypes.Structure):
    _fields_ = (
        ("pbuf", _Protobuf),
        ("stderr_buffer", ctypes.c_void_p),
        ("error", ctypes.POINTER(_Error)),
    )


_lock = threading.Lock()
_library: ctypes.CDLL | None = None


def library_path() -> str:
    return os.environ.get("SF_PG_QUERY_LIB", DEFAULT_LIBRARY)


def _load() -> ctypes.CDLL:
    global _library
    if _library is not None:
        return _library
    with _lock:
        if _library is not None:
            return _library
        path = library_path()
        try:
            lib = ctypes.CDLL(path)
        except OSError as error:
            raise LibraryUnavailableError(f"libpg_query can't be loaded from {path}") from error
        lib.pg_query_parse_opts.argtypes = (ctypes.c_char_p, ctypes.c_int)
        lib.pg_query_parse_opts.restype = _ParseResult
        lib.pg_query_free_parse_result.argtypes = (_ParseResult,)
        lib.pg_query_free_parse_result.restype = None
        lib.pg_query_scan.argtypes = (ctypes.c_char_p,)
        lib.pg_query_scan.restype = _ScanResult
        lib.pg_query_free_scan_result.argtypes = (_ScanResult,)
        lib.pg_query_free_scan_result.restype = None
        version = json.loads(_parse(lib, b"SELECT 1")).get("version")
        if version != PG_VERSION_NUM:
            raise LibraryUnavailableError(
                f"libpg_query at {path} reports grammar {version}, expected {PG_VERSION_NUM}"
            )
        _library = lib
        return lib


def available() -> bool:
    """True when the library loads and is the expected version."""
    try:
        _load()
    except LibraryUnavailableError:
        return False
    return True


def _error(pointer: ctypes._Pointer[_Error]) -> ParseError:
    error = pointer.contents
    message = (error.message or b"syntax error").decode("utf-8", errors="replace")
    return ParseError(message, error.cursorpos - 1 if error.cursorpos > 0 else None)


def _encode(sql: str) -> bytes:
    data = sql.encode("utf-8")
    if b"\x00" in data:
        # A C string ends at NUL; PostgreSQL refuses NUL in query text as well.
        raise ParseError("The query contains a NUL character.", sql.index("\x00"))
    return data


def _parse(lib: ctypes.CDLL, data: bytes) -> str:
    result: _ParseResult = lib.pg_query_parse_opts(data, _PARSE_DEFAULT)
    try:
        if result.error:
            raise _error(result.error)
        return ctypes.string_at(result.parse_tree).decode("utf-8")
    finally:
        lib.pg_query_free_parse_result(result)


def parse_sql_json(sql: str) -> str:
    """libpg_query's JSON parse tree for `sql`; raises ParseError."""
    return _parse(_load(), _encode(sql))


def scan(sql: str) -> list[Token]:
    """The scanner's tokens for `sql`, with character offsets; raises ParseError."""
    lib = _load()
    data = _encode(sql)
    result: _ScanResult = lib.pg_query_scan(data)
    try:
        if result.error:
            raise _error(result.error)
        raw = ctypes.string_at(result.pbuf.data, result.pbuf.len)
    finally:
        lib.pg_query_free_scan_result(result)
    chars = _char_offsets(data)
    return [
        Token(chars[start], chars[end], TOKEN_NAMES.get(token, str(token)), _kind(kind))
        for start, end, token, kind in decode_scan_result(raw)
    ]


def _kind(value: int) -> str:
    return _KEYWORD_KINDS[value] if 0 <= value < len(_KEYWORD_KINDS) else str(value)


def _char_offsets(data: bytes) -> list[int]:
    """Maps each UTF-8 byte offset (0..len) to the number of characters before it."""
    offsets = [0] * (len(data) + 1)
    chars = 0
    for index, byte in enumerate(data):
        offsets[index] = chars
        if byte & 0xC0 != 0x80:  # a character starts at this byte
            chars += 1
    offsets[len(data)] = chars
    return offsets


# ---- ScanResult protobuf (version = 1; repeated ScanToken tokens = 2) -------------------------
# ScanToken: start = 1, end = 2, token = 4, keyword_kind = 5. All varints.


def _varint(buffer: bytes, position: int) -> tuple[int, int]:
    value = 0
    shift = 0
    while True:
        if position >= len(buffer) or shift > 63:
            raise ValueError("truncated varint")
        byte = buffer[position]
        position += 1
        value |= (byte & 0x7F) << shift
        if byte < 0x80:
            return value, position
        shift += 7


def _skip(buffer: bytes, position: int, wire: int) -> int:
    if wire == 0:
        return _varint(buffer, position)[1]
    if wire == 1:
        return position + 8
    if wire == 2:
        length, position = _varint(buffer, position)
        return position + length
    if wire == 5:
        return position + 4
    raise ValueError(f"unsupported wire type {wire}")


def _fields(buffer: bytes) -> list[tuple[int, int, int | bytes]]:
    """(field number, wire type, value) for each field of one message."""
    out: list[tuple[int, int, int | bytes]] = []
    position = 0
    while position < len(buffer):
        key, position = _varint(buffer, position)
        number, wire = key >> 3, key & 7
        if wire == 0:
            value, position = _varint(buffer, position)
            out.append((number, wire, value))
        elif wire == 2:
            length, position = _varint(buffer, position)
            if position + length > len(buffer):
                raise ValueError("truncated field")
            out.append((number, wire, buffer[position : position + length]))
            position += length
        else:
            position = _skip(buffer, position, wire)
    return out


def decode_scan_result(buffer: bytes) -> list[tuple[int, int, int, int]]:
    """(start byte, end byte, token, keyword kind) for each token of a `ScanResult`."""
    tokens: list[tuple[int, int, int, int]] = []
    for number, wire, value in _fields(buffer):
        if number != 2 or wire != 2 or not isinstance(value, bytes):
            continue
        token = {1: 0, 2: 0, 4: 0, 5: 0}
        for inner, inner_wire, inner_value in _fields(value):
            if inner in token and inner_wire == 0 and isinstance(inner_value, int):
                token[inner] = inner_value
        tokens.append((token[1], token[2], token[4], token[5]))
    return tokens
