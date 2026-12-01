"""Splits tokens into statements at top-level `;` (FR-052).

A `;` inside a string, quoted identifier, comment or dollar quote is never a token of its own, so
it can't split a statement. Empty statements count toward the cap, so a flood of `;` is refused
like any other oversized script.
"""

from dataclasses import dataclass

from schema_engine.sqlimport.lexer import Kind, Token
from schema_engine.sqlimport.limits import MAX_STATEMENTS, Deadline, ImportRefusedError


@dataclass(frozen=True, slots=True)
class Statement:
    tokens: list[Token]

    @property
    def line(self) -> int:
        return self.tokens[0].line

    @property
    def column(self) -> int:
        return self.tokens[0].column


def split(tokens: list[Token], deadline: Deadline | None = None) -> tuple[list[Statement], int]:
    """Non-empty statements, and the number of statements including empty ones."""
    deadline = deadline or Deadline()
    statements: list[Statement] = []
    current: list[Token] = []
    count = 0
    for token in tokens:
        deadline.tick()
        if token.kind is Kind.OP and token.value == ";":
            count += 1
            if count > MAX_STATEMENTS:
                raise ImportRefusedError(
                    "TOO_MANY_STATEMENTS",
                    f"The script has more than {MAX_STATEMENTS:,} statements.",
                )
            if current:
                statements.append(Statement(current))
            current = []
        else:
            current.append(token)
    if current:
        count += 1
        if count > MAX_STATEMENTS:
            raise ImportRefusedError(
                "TOO_MANY_STATEMENTS",
                f"The script has more than {MAX_STATEMENTS:,} statements.",
            )
        statements.append(Statement(current))
    return statements, count
