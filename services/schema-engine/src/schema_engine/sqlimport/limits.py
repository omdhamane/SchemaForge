"""Input limits of the SQL import (FR-050 - FR-053; research R3).

The script is untrusted text: it is decoded strictly, capped in size, statement count, nesting
depth and parse time. The deadline is cooperative: every loop over the input calls `Deadline.tick`,
which checks the clock every 1,024 steps, so a hostile input can't keep a worker busy past the
limit (Python threads can't be killed).
"""

import time
from collections.abc import Callable

MAX_BYTES = 1024 * 1024
MAX_STATEMENTS = 10_000
MAX_DEPTH = 64
TIME_LIMIT_SECONDS = 3.0
_CHECK_EVERY = 1024


class ImportRefusedError(Exception):
    """The input is refused before parsing (413 for size, 422 otherwise)."""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason
        self.message = message


class ImportTimeoutError(Exception):
    """Parsing took longer than the time limit (504 IMPORT_TIMEOUT)."""


class Deadline:
    def __init__(
        self,
        seconds: float = TIME_LIMIT_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._clock = clock
        self._end = clock() + seconds
        self._steps = 0

    def tick(self) -> None:
        self._steps += 1
        if self._steps % _CHECK_EVERY == 0:
            self.check()

    def check(self) -> None:
        if self._clock() > self._end:
            raise ImportTimeoutError


def decode(data: bytes) -> str:
    """The script's text: at most 1 MiB, strict UTF-8 (which rules out lone surrogates), no NUL;
    a leading BOM is dropped (FR-050, FR-051)."""
    if len(data) > MAX_BYTES:
        raise ImportRefusedError("TOO_LARGE", "The script is larger than 1 MB.")
    try:
        text = data.decode("utf-8", errors="strict")
    except UnicodeDecodeError as error:
        raise ImportRefusedError(
            "INVALID_UTF8",
            f"The script isn't valid UTF-8 text (byte {error.start + 1}).",
        ) from None
    if "\x00" in text:
        raise ImportRefusedError("CONTAINS_NUL", "The script contains a NUL character.")
    return text.removeprefix("﻿")
