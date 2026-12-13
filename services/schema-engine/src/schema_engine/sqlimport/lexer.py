"""PostgreSQL 17 lexer for the SQL import (FR-011; research R2).

One pass over the text, linear in its length: every pattern below is anchored and possessive or
atomic, and comments and dollar quotes are scanned with `str.find`, so no input makes the lexer
backtrack. Each token keeps its source offsets, its 1-based line and its 1-based column in UTF-16
code units (as the editor's textarea counts). Unquoted identifiers are folded to lowercase.

An unterminated string, quoted identifier, dollar quote or comment becomes one `ERROR` token that
runs to the end of the text; the statement it starts in is reported as a syntax error.

With `brackets=True` (SQL Server scripts, feature 012) `[name]` is a `QUOTED` token, `]]` standing
for `]`; PostgreSQL has no bracket identifiers (its brackets are array subscripts).
"""

import re
from dataclasses import dataclass
from enum import Enum

from schema_engine.sqlimport.limits import MAX_DEPTH, Deadline
from schema_engine.validation.text import lower


class Kind(Enum):
    WORD = "word"  # unquoted identifier or keyword; `value` is folded to lowercase
    QUOTED = "quoted"  # "quoted identifier"; `value` is the name
    STRING = "string"  # '…', E'…', $tag$…$tag$; `value` is the content
    NUMBER = "number"
    OP = "op"  # punctuation and operators: ( ) , ; . [ ] :: etc.
    ERROR = "error"


@dataclass(frozen=True, slots=True)
class Token:
    kind: Kind
    value: str
    start: int
    end: int
    line: int
    column: int

    def is_word(self, *words: str) -> bool:
        return self.kind is Kind.WORD and self.value in words


@dataclass(frozen=True, slots=True)
class LexResult:
    text: str
    tokens: list[Token]


_SPACE = re.compile(r"[ \t\n\r\f\v]++")
_LINE_COMMENT = re.compile(r"--[^\n\r]*+")
_WORD = re.compile(r"[A-Za-z_\u0080-\U0010ffff][A-Za-z0-9_$\u0080-\U0010ffff]*+")
_QUOTED = re.compile(r'"(?:[^"]++|"")*+"')
_STRING = re.compile(r"'(?:[^']++|'')*+'")
_BRACKETED = re.compile(r"\[(?:[^\]]++|\]\])*+\]")
_ESTRING = re.compile(r"[eE]'(?:[^'\\]++|\\.|'')*+'", re.DOTALL)
_DOLLAR_TAG = re.compile(r"\$(?:[A-Za-z_\u0080-\U0010ffff][A-Za-z0-9_\u0080-\U0010ffff]*+)?\$")
_NUMBER = re.compile(r"(?:[0-9]++(?:\.[0-9]*+)?|\.[0-9]++)(?:[eE][+-]?[0-9]++)?")
_PARAM = re.compile(r"\$[0-9]++")
_OP = re.compile(r"::|[+\-*/<>=~!@#%^&|`?]++|[(),;.\[\]:]")
_PUNCTUATION = frozenset("(),;[]")
_ESCAPES = {"n": "\n", "t": "\t", "r": "\r", "b": "\b", "f": "\f", "\\": "\\", "'": "'"}


class _Position:
    """Line and UTF-16 column of an offset, advanced incrementally (linear overall)."""

    def __init__(self, text: str) -> None:
        self._text = text
        self._offset = 0
        self.line = 1
        self.column = 1

    def advance(self, to: int) -> None:
        text = self._text
        segment = text[self._offset : to]
        breaks = segment.count("\n") + segment.count("\r") - segment.count("\r\n")
        if breaks:
            self.line += breaks
            last = max(segment.rfind("\n"), segment.rfind("\r"))
            tail = segment[last + 1 :]
            self.column = 1 + len(tail) + sum(1 for ch in tail if ord(ch) > 0xFFFF)
        else:
            self.column += len(segment) + sum(1 for ch in segment if ord(ch) > 0xFFFF)
        self._offset = to


def _unescape_e(body: str) -> str:
    out: list[str] = []
    i = 0
    while i < len(body):
        ch = body[i]
        if ch == "\\" and i + 1 < len(body):
            nxt = body[i + 1]
            out.append(_ESCAPES.get(nxt, nxt))
            i += 2
        elif ch == "'" and i + 1 < len(body) and body[i + 1] == "'":
            out.append("'")
            i += 2
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def _block_comment_end(text: str, start: int, deadline: Deadline) -> int | None:
    """End offset of the nested comment starting at `start`, or None if unterminated or too deep."""
    depth = 0
    i = start
    while True:
        deadline.tick()
        opening = text.find("/*", i)
        closing = text.find("*/", i)
        if closing == -1:
            return None
        if opening != -1 and opening < closing:
            depth += 1
            if depth > MAX_DEPTH:
                return None
            i = opening + 2
        else:
            depth -= 1
            i = closing + 2
            if depth == 0:
                return i


def tokenize(text: str, deadline: Deadline | None = None, *, brackets: bool = False) -> LexResult:
    deadline = deadline or Deadline()
    tokens: list[Token] = []
    pos = _Position(text)
    i = 0
    n = len(text)

    def add(kind: Kind, value: str, start: int, end: int) -> None:
        pos.advance(start)
        tokens.append(Token(kind, value, start, end, pos.line, pos.column))

    while i < n:
        deadline.tick()
        ch = text[i]
        if brackets and ch == "[":
            match = _BRACKETED.match(text, i)
            if match is None:
                add(Kind.ERROR, "unterminated bracketed name", i, n)
                break
            add(Kind.QUOTED, match.group()[1:-1].replace("]]", "]"), i, match.end())
            i = match.end()
            continue
        if ch in _PUNCTUATION:
            add(Kind.OP, ch, i, i + 1)
            i += 1
            continue
        if match := _SPACE.match(text, i):
            i = match.end()
            continue
        if text.startswith("--", i):
            match = _LINE_COMMENT.match(text, i)
            assert match is not None
            i = match.end()
            continue
        if text.startswith("/*", i):
            end = _block_comment_end(text, i, deadline)
            if end is None:
                add(Kind.ERROR, "unterminated comment", i, n)
                break
            i = end
            continue
        if ch in "eE" and text.startswith("'", i + 1):
            match = _ESTRING.match(text, i)
            if match is None:
                add(Kind.ERROR, "unterminated string", i, n)
                break
            add(Kind.STRING, _unescape_e(match.group()[2:-1]), i, match.end())
            i = match.end()
            continue
        if ch == "'":
            match = _STRING.match(text, i)
            if match is None:
                add(Kind.ERROR, "unterminated string", i, n)
                break
            add(Kind.STRING, match.group()[1:-1].replace("''", "'"), i, match.end())
            i = match.end()
            continue
        if ch == '"':
            match = _QUOTED.match(text, i)
            if match is None:
                add(Kind.ERROR, "unterminated quoted identifier", i, n)
                break
            add(Kind.QUOTED, match.group()[1:-1].replace('""', '"'), i, match.end())
            i = match.end()
            continue
        if ch == "$":
            if match := _PARAM.match(text, i):
                add(Kind.OP, match.group(), i, match.end())
                i = match.end()
                continue
            if match := _DOLLAR_TAG.match(text, i):
                tag = match.group()
                close = text.find(tag, match.end())
                if close == -1:
                    add(Kind.ERROR, "unterminated dollar-quoted string", i, n)
                    break
                add(Kind.STRING, text[match.end() : close], i, close + len(tag))
                i = close + len(tag)
                continue
        if match := _WORD.match(text, i):
            add(Kind.WORD, lower(match.group()), i, match.end())
            i = match.end()
            continue
        if match := _NUMBER.match(text, i):
            add(Kind.NUMBER, match.group(), i, match.end())
            i = match.end()
            continue
        if match := _OP.match(text, i):
            op = match.group()
            # As in PostgreSQL, an operator ends where a comment starts (`=--` is `=` + comment).
            cut = min((k for k in (op.find("--"), op.find("/*")) if k > 0), default=len(op))
            add(Kind.OP, op[:cut], i, i + cut)
            i += cut
            continue
        add(Kind.ERROR, f"unexpected character {ch!r}", i, i + 1)
        i += 1
    return LexResult(text, tokens)
