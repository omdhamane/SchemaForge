# Feature 018 — Plan: a BSD-licensed parser binding instead of pglast

- **Date**: 2026-12-25
- **Status**: Proposed. Replaces S1's pglast dependency if it's adopted. Step 1 (spike S1b) gives
  the evidence for that decision.
- **Why**: Phase 0 S1 ([phase0-findings.md](phase0-findings.md)) passed technically, but pglast is
  **GPL-3.0-or-later**, and the engine image is published by `release.yml`. The parser underneath,
  libpg_query, is **BSD-3-Clause**, and the spike's `analyze_select` already walks libpg_query's
  JSON tree, not pglast's Python AST.

## What exists today (checked 2026-12-25)

| Option | Licence | State | Verdict |
|---|---|---|---|
| `pglast` 7.25 (PG 17) | GPL-3.0-or-later | Maintained; musllinux wheels | The licence is the problem |
| `pg_query` / `pg-query` 0.29 on PyPI | GPLv3+ | Last release 2018; no musl wheels | No |
| `psqlparse` 0.2.5 | BSD | Last release 2016 (PostgreSQL 9.x grammar) | No |
| **libpg_query `17-6.2.5`**, called directly | **BSD-3-Clause** (PostgreSQL code under the PostgreSQL Licence; vendored protobuf-c and xxhash, BSD-2) | Released 2026-09-30. PostgreSQL 17.7, the same grammar pglast 7.25 uses. Includes the 17-6.2.4 security fixes from the Cure53 audit | **Use this**, through our own ctypes binding |

The key finding is that **libpg_query 17-6.2.x has a pretty-printing deparser that re-inserts
comments** (added in 17-6.2.0). It is used through `pg_query_deparse_protobuf_opts` and
`pg_query_deparse_comments_for_query`, with options `pretty_print`, `indent_size`,
`max_line_length` and `commas_start_of_line`. So the BSD route does **not** have to give up
`/sql/format`. It may also fix the two S1 problems with pglast's prettifier: comments being moved,
and `RecursionError` on long UNION chains. Spike S1b has to measure both.

## Design

### The binding: `schema_engine/sqlparse/pg_query.py`

- About 150 lines of **ctypes** (standard library). There is no Python extension to compile and no
  new Python dependency. It is typed for `mypy --strict`.
- It loads `libpg_query.so` from `SF_PG_QUERY_LIB` (default `/app/lib/libpg_query.so`). At import,
  it fails fast unless the JSON `version` field is `170007`, so a library/grammar mismatch can't
  slip through.
- Functions bound:

| C function | Used for |
|---|---|
| `pg_query_parse_opts` | JSON tree → `analyze_select`. Same JSON as the spike, so the analyser only changes its import |
| `pg_query_scan` | Tokens for the 8 positions that come from a keyword search, and for the "next token" after a `;`. The result is protobuf, decoded by a ~40-line varint reader for `ScanResult.tokens{start, end, token, keyword_kind}`. No protobuf dependency |
| `pg_query_parse_protobuf` + `pg_query_deparse_comments_for_query` + `pg_query_deparse_protobuf_opts` | `/sql/format`. The protobuf tree is passed back to C as opaque bytes and never decoded in Python |
| `pg_query_free_*` | Every result is freed in a `finally` |

- **Not bound**: `pg_query_normalize` (where GHSA-6ggm-xmc9-8ffg was), fingerprint, PL/pgSQL,
  split and summary. Less native surface.
- **Errors**: `PgQueryError.message` and `cursorpos` become `ParseError(message, position)`. The
  header says `cursorpos` is a "char in query", and pglast reported a 0-based index. Whether it is
  0- or 1-based is checked by the corpus's syntax-error cases, not assumed.
- **Concurrency**: libpg_query is designed to be thread-safe (per-thread memory contexts), and
  ctypes releases the GIL during the call, so the engine's thread pool parses in parallel. A C call
  can't be interrupted, so the engine's cooperative deadline doesn't apply inside it. A **size
  cap** bounds it instead: S1 measured 6–12 ms to parse 100 KB.

### The analyser and the formatter

- `spikes/018/s1-pglast/analyzer.py` moves to `schema_engine/sqlworksheet/analyze.py`, replacing
  only its `parser.parse_sql_json` and `parser.scan` calls. The iterative walker, the allowlist,
  the relation rules and the UTF-8-byte → UTF-16 position conversion stay as they are.
- The 110-query corpus becomes the **contract test suite**. The 100 KB timings become a
  performance test with the S1 thresholds.
- `/sql/format` uses `pretty_print=true`, `indent_size=4` and `max_line_length=80`, with comments
  from `pg_query_deparse_comments_for_query`. It keeps S1's guards:
  - the round-trip parse tree must be equal;
  - the comment-token count must not change;
  - a size cap.

### Building it (engine Dockerfile)

```text
FROM ${PYTHON_IMAGE} AS libpg_query          # same pinned python:3.13-alpine digest
ARG LIBPG_QUERY_VERSION=17-6.2.5
ARG LIBPG_QUERY_SHA256=<pinned in Phase 1>
RUN apk add --no-cache build-base \
 && wget -O /tmp/src.tgz https://github.com/pganalyze/libpg_query/archive/refs/tags/${LIBPG_QUERY_VERSION}.tar.gz \
 && echo "${LIBPG_QUERY_SHA256}  /tmp/src.tgz" | sha256sum -c - \
 && tar -xzf /tmp/src.tgz -C /tmp && cd /tmp/libpg_query-* \
 && make -j"$(nproc)" build_shared && strip libpg_query.so* \
 && install -D -m 0444 libpg_query.so* /out/lib/ && install -D -m 0444 LICENSE /out/licenses/libpg_query.LICENSE
...
FROM ${PYTHON_IMAGE} AS runtime
COPY --from=libpg_query /out/lib /app/lib
COPY --from=libpg_query /out/licenses /app/licenses
```

- The compiler stays in the build stage, so the runtime image has no toolchain. That keeps feature
  007 research R1's "no C toolchain in the engine image".
- **Cost**: about 90–100 s uncached. That is an estimate from S1's measured 91–103 s pglast sdist
  build, which compiles the same PostgreSQL sources. It is cached by BuildKit while the version ARG
  is unchanged. `release.yml` builds only `linux/amd64`, so it's paid once per release build.
- **Reproducibility**: `infra/compose/check-reproducible.mjs` requires identical rebuilds. The
  build needs `SOURCE_DATE_EPOCH` and no `__DATE__`/`__TIME__` in the sources. S1b checks this by
  building twice and comparing SHA-256s.

### CI and local development

- **`engine` job (ubuntu, native pytest)**: build `libpg_query.so` once with `make build_shared`,
  cache it with `actions/cache` keyed on the version, and export `SF_PG_QUERY_LIB`.
- **Windows**: `Makefile.msvc` only builds a static `pg_query.lib`, not a DLL. Parser tests carry a
  `pg_query` marker and are **skipped, with a clear message**, when the library isn't found.
  Developers run them in CI or in WSL, where `make build_shared` works as on Linux. Everything else
  in the engine keeps running natively on Windows.
- **The `container` job**: unchanged. It already builds and scans the engine image.

### Licence and supply chain

- **Notices**: BSD-3, the PostgreSQL Licence and the protobuf-c/xxhash BSD-2 licences all require
  shipping their notices. Put `LICENSE` (which covers the bundled code) in `/app/licenses/` in the
  image, and list it in the release notes.
- **Tracking**: Trivy and the OSV scanner **won't see** a hand-built `.so`; there's no package
  metadata. So:
  - pin version, URL and SHA-256 in one place (Dockerfile ARGs, mirrored in
    `services/schema-engine/native/libpg_query.lock`);
  - add a CI check that fails when GitHub's security advisories for `pganalyze/libpg_query` list one
    affecting the pinned version;
  - add a monthly reminder to check for a newer `17-*` release.
- **Native code parsing untrusted input**: this was accepted for `sqlimport`'s Python parser; now
  it's C in the engine process. Mitigations:
  - the size cap;
  - only parse, scan and deparse are bound;
  - the engine already runs non-root, read-only, with no capabilities;
  - a Hypothesis fuzz test (random bytes and SQL fragments) in the engine suite;
  - the database is still the security boundary (S3). The analyser is UX and defence in depth.

## Steps

| # | Step | Output | Estimate |
|---|---|---|---|
| 1 | **Spike S1b** in `spikes/018/s1b-libpg-query/`, run by `spike-018.yml`: build 17-6.2.5 on the pinned alpine; the ctypes binding plus the scan decoder; the S1 corpus and timings; formatter round-trip, comments and the 540-arm UNION; two builds → equal SHA-256; image size; Trivy | An S1b table in the findings, compared with pglast | 1 day |
| 2 | Decision recorded in the feature 018 ADR (BSD binding vs pglast) | ADR | — |
| 3 | Binding and decoder in `schema_engine/sqlparse/`, with unit tests and the Hypothesis fuzz test | Engine module | 1–1.5 days |
| 4 | Dockerfile build stage, licence files, lock file, advisory check, CI cache, `pg_query` test marker | Image and CI | 1 day |
| 5 | Port `analyze_select`; the corpus as contract tests; the performance test | Engine endpoint | 1 day |
| 6 | `/sql/format` on the deparser (if it is kept in v1) | Engine endpoint | 0.5–1 day |

Steps 3–6 come to about 4–5 days, against about half a day for pglast. The difference is the cost
of avoiding the GPL dependency.

## Risks and what S1b settles

- **Deparser formatting is new** (17-6.2.0, December 2025). Its output style and comment placement
  are unproven for us. If they're poor, `/sql/format` is dropped from v1. The analyser doesn't
  depend on it.
- **`cursorpos` base and offset units**: settled by the corpus's syntax-error cases.
- **Reproducible builds**: if two builds differ, the build needs fixing (flags, `SOURCE_DATE_EPOCH`)
  before it can pass `check-reproducible.mjs`.
- **Upgrades are manual**: no Dependabot. The advisory check and the monthly reminder replace it.
