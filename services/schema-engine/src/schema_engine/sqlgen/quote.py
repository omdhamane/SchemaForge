"""Identifier quoting (FR-017; contracts/sql-generation.md section 4).

A name is emitted bare only when the naming contract says it needs no quotes; otherwise it is
wrapped in double quotes with every embedded double quote doubled, so no name can end an
identifier, a statement or start a comment.
"""

from schema_engine.validation.naming import needs_quoting


def quote_ident(name: str) -> str:
    if not needs_quoting(name):
        return name
    return '"' + name.replace('"', '""') + '"'
