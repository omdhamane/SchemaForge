#!/usr/bin/env node
/**
 * Checks that building the same commit again yields identical editor files (feature 002, T034;
 * FR-019, SC-008). Byte-identical image layers are not required, only the served files under /srv.
 *
 * Usage: node infra/compose/check-reproducible.mjs [image]   (default: schemaforge/web:local)
 * The given image must already be built from the current working tree; this script builds it once
 * more with --no-cache as schemaforge/web:repro and compares sha256 checksums of every /srv file.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const original = process.argv[2] ?? "schemaforge/web:local";
const rebuilt = "schemaforge/web:repro";

const run = (args, inherit = false) =>
  execFileSync("docker", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: inherit ? ["ignore", "inherit", "inherit"] : ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });

/** sha256 of every file under /srv in the image, as a Map path → checksum. */
function checksums(image) {
  const out = run([
    "run",
    "--rm",
    "--network",
    "none",
    "--entrypoint",
    "find",
    image,
    "/srv",
    "-type",
    "f",
    "-exec",
    "sha256sum",
    "{}",
    "+",
  ]);
  return new Map(
    out
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [sum, ...path] = line.trim().split(/\s+/);
        return [path.join(" "), sum];
      }),
  );
}

console.log(`Rebuilding ${original} without cache as ${rebuilt} …`);
run(["build", "--no-cache", "-q", "-f", "apps/web/Dockerfile", "-t", rebuilt, "."], false);

const a = checksums(original);
const b = checksums(rebuilt);
const paths = [...new Set([...a.keys(), ...b.keys()])].sort();
const differing = paths.filter((p) => a.get(p) !== b.get(p));

run(["image", "rm", rebuilt]);

if (differing.length > 0) {
  for (const p of differing) {
    console.log(`FAIL  ${p}: ${a.get(p) ?? "(missing)"} vs ${b.get(p) ?? "(missing)"}`);
  }
  process.exit(1);
}
console.log(`PASS  ${paths.length} files under /srv are identical in both builds`);
