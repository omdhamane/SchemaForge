"""String helpers with JavaScript semantics, so results don't depend on the language (FR-032).

The shared contracts were written against the editor's TypeScript engine. Where Python's defaults
differ, these helpers pin the contract's meaning (research R6):

- trimming removes only ASCII space, tab, LF and CR (`validation-rules.md`), unlike `str.strip()`;
- ordering by UTF-16 code units, like JavaScript's `<` on strings, unlike Python's code-point order;
- lengths in UTF-8 bytes, as PostgreSQL's 63-byte identifier limit counts them.
"""

import re

_ASCII_TRIM = re.compile(r"^[ \t\n\r]+|[ \t\n\r]+$")


def ascii_trim(text: str) -> str:
    """Removes leading and trailing ASCII whitespace (space, tab, LF, CR) only."""
    return _ASCII_TRIM.sub("", text)


def code_unit_key(text: str) -> bytes:
    """Sort key that orders strings by UTF-16 code units, as JavaScript compares them.

    Big-endian UTF-16 bytes compare in code-unit order. `surrogatepass` keeps the function total;
    documents with lone surrogates are refused before any comparison happens.
    """
    return text.encode("utf-16-be", "surrogatepass")


def utf8_len(text: str) -> int:
    """Length of `text` in UTF-8 bytes."""
    return len(text.encode("utf-8", "surrogatepass"))


def lower(text: str) -> str:
    """Unicode default lowercase, identical to JavaScript's `toLowerCase()` (no locale).

    Python's `str.lower()` already implements the same mapping, including the context-sensitive
    final sigma; the wrapper names the contract and gives tests one place to pin it.
    """
    return text.lower()
