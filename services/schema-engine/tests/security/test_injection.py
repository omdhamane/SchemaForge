"""Names can't inject SQL (T086; FR-017, SC-008, Constitution V.6).

Scans the script generated for `semantic/injection-names` the way PostgreSQL reads it (quoted
identifiers with doubled quotes, standard-conforming string literals, comments) and checks that:
- outside quoted identifiers and string literals there is no comment opener except the header,
  and every `;` ends a statement line;
- every name from the model appears in the script only inside its quoted identifier.
"""

import json
import re

from schema_engine.document.parse import parse_document
from schema_engine.sqlgen.generate import generate_sql
from schema_engine.sqlgen.quote import quote_ident
from tests.conftest import FX

FIXTURE = FX / "semantic" / "injection-names.json"


def _segments(sql: str) -> list[tuple[str, str]]:
    """Splits SQL into ("code" | "ident" | "string" | "comment", text) segments."""
    out: list[tuple[str, str]] = []
    i, code_start = 0, 0
    while i < len(sql):
        ch = sql[i]
        if ch in "\"'":
            out.append(("code", sql[code_start:i]))
            j = i + 1
            while True:
                j = sql.index(ch, j)
                if j + 1 < len(sql) and sql[j + 1] == ch:  # doubled quote: still inside
                    j += 2
                    continue
                break
            out.append(("ident" if ch == '"' else "string", sql[i : j + 1]))
            i = code_start = j + 1
        elif sql.startswith("--", i):
            out.append(("code", sql[code_start:i]))
            end = sql.index("\n", i)
            out.append(("comment", sql[i:end]))
            i = code_start = end
        elif sql.startswith("/*", i):
            out.append(("code", sql[code_start:i]))
            end = sql.index("*/", i) + 2
            out.append(("comment", sql[i:end]))
            i = code_start = end
        else:
            i += 1
    out.append(("code", sql[code_start:]))
    return out


def _names(model_json: dict[str, object]) -> list[str]:
    schema = model_json["schema"]
    assert isinstance(schema, dict)
    names: list[str] = []
    for table in schema["tables"]:
        names.append(table["name"])
        names.extend(c["name"] for c in table["columns"])
        if table["primaryKey"] and table["primaryKey"]["name"]:
            names.append(table["primaryKey"]["name"])
        names.extend(u["name"] for u in table["uniqueConstraints"] if u["name"])
        names.extend(i["name"] for i in table["indexes"] if i["name"])
    names.extend(fk["name"] for fk in schema["foreignKeys"] if fk["name"])
    return names


def test_no_name_escapes_its_identifier() -> None:
    sql = generate_sql(parse_document(FIXTURE.read_bytes()))
    segments = _segments(sql)

    comments = [text for kind, text in segments if kind == "comment"]
    assert comments == [line for line in sql.splitlines()[:2]], "only the two header lines"

    code = "".join(text for kind, text in segments if kind == "code")
    for line in code.splitlines():
        assert ";" not in line.rstrip()[:-1], f"';' inside a statement: {line!r}"
    assert "/*" not in code
    assert "--" not in code

    idents = [text for kind, text in segments if kind == "ident"]
    for name in _names(json.loads(FIXTURE.read_text(encoding="utf-8"))):
        quoted = quote_ident(name)
        if quoted == name:
            continue  # a plain identifier (e.g. "id") can't carry anything
        assert quoted in idents, f"{name!r} is not emitted as one quoted identifier"
        # As a whole token: "user" may appear inside the bare derived name user_pkey.
        token = re.compile(rf"(?<![A-Za-z0-9_$]){re.escape(name)}(?![A-Za-z0-9_$])")
        assert not token.search(code), f"{name!r} appears outside its quotes"


def test_the_string_default_is_one_literal() -> None:
    sql = generate_sql(parse_document(FIXTURE.read_bytes()))
    strings = [text for kind, text in _segments(sql) if kind == "string"]
    assert "'x''; DROP TABLE customer; --'" in strings
    assert all("DROP TABLE" not in t for k, t in _segments(sql) if k == "code")
