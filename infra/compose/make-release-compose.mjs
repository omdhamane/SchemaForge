#!/usr/bin/env node
/**
 * Writes compose.release.yaml from compose.yaml: the same stack, run from the images the release
 * workflow publishes (.github/workflows/release.yml) instead of building them. Every `build:`
 * section is removed and every local image `schemaforge/<name>:local` becomes
 * `ghcr.io/omdhamane/schemaforge-<name>:${SF_VERSION}`. Third-party images (rabbitmq, redis) stay
 * pinned by digest, as in compose.yaml.
 *
 *   node infra/compose/make-release-compose.mjs          rewrite compose.release.yaml
 *   node infra/compose/make-release-compose.mjs --check  exit 1 if it is out of date (CI, verify.cmd)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SOURCE = `${ROOT}compose.yaml`;
const TARGET = `${ROOT}compose.release.yaml`;
export const REGISTRY = "ghcr.io/omdhamane";

const HEADER = `# GENERATED from compose.yaml by infra/compose/make-release-compose.mjs; do not edit by hand.
# The SchemaForge stack from published images (no build): see README.md, "Run without building".
#   Pull:   SF_VERSION=<version> docker compose -f compose.release.yaml pull
#   Start:  SF_VERSION=<version> docker compose -f compose.release.yaml up -d --wait
#   Stop:   docker compose -f compose.release.yaml down
# <version> is a release tag without its "v" (tag v1.2.0 → SF_VERSION=1.2.0). The project name is
# the same as compose.yaml's, so the two share volumes: run one of them at a time.
`;

export function releaseCompose(source) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  // Drop compose.yaml's own leading comment block; the header replaces it.
  let start = 0;
  while (start < lines.length && lines[start].startsWith("#")) start++;
  const out = [];
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    const build = /^(\s+)build:\s*$/.exec(line);
    if (build) {
      // Skip the build block: every following line indented deeper than `build:`.
      const indent = build[1].length;
      while (
        i + 1 < lines.length &&
        (lines[i + 1].trim() === "" ? false : lines[i + 1].search(/\S/) > indent)
      )
        i++;
      continue;
    }
    out.push(
      line.replace(
        /image: schemaforge\/([a-z0-9-]+):local\b/,
        (_, name) =>
          `image: ${REGISTRY}/schemaforge-${name}:\${SF_VERSION:?set SF_VERSION to a release, e.g. 1.0.0}`,
      ),
    );
  }
  const body = out.join("\n");
  if (/\bbuild:/.test(body) || /schemaforge\/[a-z0-9-]+:local/.test(body)) {
    throw new Error("compose.release.yaml would still build or use a local image");
  }
  return `${HEADER}${body.replace(/^\n+/, "")}`;
}

/** The images of compose.release.yaml that .github/workflows/release.yml doesn't publish. */
export function unpublished(release, workflow) {
  const images = new Set(
    [...release.matchAll(/schemaforge-([a-z0-9-]+):\$\{SF_VERSION/g)].map((m) => m[1]),
  );
  // Matrix entries, however Prettier wraps them: `{ image: web, ... }` or `image: web,` alone.
  const published = new Set(
    [...workflow.matchAll(/\bimage: ([a-z0-9-]+)\s*[,}\n]/g)].map((m) => m[1]),
  );
  return [...images].filter((image) => !published.has(image));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const expected = releaseCompose(readFileSync(SOURCE, "utf8"));
  const missing = unpublished(
    expected,
    readFileSync(`${ROOT}.github/workflows/release.yml`, "utf8"),
  );
  if (missing.length > 0) {
    console.error(`release.yml doesn't publish: ${missing.join(", ")}`);
    process.exit(1);
  }
  if (process.argv.includes("--check")) {
    let current = "";
    try {
      current = readFileSync(TARGET, "utf8").replace(/\r\n/g, "\n");
    } catch {
      // Missing counts as out of date.
    }
    if (current !== expected) {
      console.error(
        "compose.release.yaml is out of date: run node infra/compose/make-release-compose.mjs",
      );
      process.exit(1);
    }
    console.log("compose.release.yaml is up to date.");
  } else {
    writeFileSync(TARGET, expected);
    console.log("wrote compose.release.yaml");
  }
}
