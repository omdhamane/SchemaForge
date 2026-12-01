"""Canonical element IDs for imported models (FR-018; research R8).

ULIDs: 48 bits of milliseconds and 80 random bits in Crockford base32, after the element's
prefix (`tbl_`, `col_`, …). Within one import the IDs of each kind increase in the order the
elements are created, so sorting by ID keeps script order (the generator orders by ID).
"""

import secrets
import time
from collections.abc import Callable

_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
_RANDOM_BITS = 80


def _encode(value: int, length: int) -> str:
    chars = []
    for _ in range(length):
        value, digit = divmod(value, 32)
        chars.append(_ALPHABET[digit])
    return "".join(reversed(chars))


class IdFactory:
    def __init__(
        self,
        now_ms: Callable[[], int] = lambda: time.time_ns() // 1_000_000,
        random_bits: Callable[[int], int] = secrets.randbits,
    ) -> None:
        self._time = now_ms() & ((1 << 48) - 1)
        # One time stamp per import, and a counter on top of a random start: monotonic and unique.
        self._next = random_bits(_RANDOM_BITS - 16)

    def new_id(self, prefix: str) -> str:
        value = (self._time << _RANDOM_BITS) | self._next
        self._next += 1
        return f"{prefix}_{_encode(value, 26)}"
