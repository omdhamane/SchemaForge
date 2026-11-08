#!/usr/bin/env node
/**
 * Checks that building the same commit again yields identical application files (feature 002,
 * T034; FR-019, SC-008; extended by feature 003, T082). Byte-identical image layers are not
 * required, only the files each image serves or runs.
 *
 * Usage:
 *   node infra/compose/check-reproducible.mjs                 web, api-gateway and schema-engine
 *   node infra/compose/check-reproducible.mjs api-gateway     one target
 * Each image must already be built from the current working tree (`docker compose build`); this
 * script builds it once more with --no-cache and compares sha256 checksums of every file under the
 * target's directory. The collector image is not checked: it only adds one committed file to a
 * pinned base image, and it has no shell to list files with.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

const TARGETS = {
  web: { image: "schemaforge/web:local", dockerfile: "apps/web/Dockerfile", root: "/srv" },
  "api-gateway": {
    image: "schemaforge/api-gateway:local",
    dockerfile: "services/api-gateway/Dockerfile",
    root: "/app",
  },
  "schema-engine": {
    image: "schemaforge/schema-engine:local",
    dockerfile: "services/schema-engine/Dockerfile",
    root: "/app",
  },
};

// Backwards compatible with feature 002's single image argument.
const requested = process.argv[2]?.replace(/^schemaforge\/([a-z-]+):local$/, "$1");
const names = requested ? [requested] : Object.keys(TARGETS);

const run = (args) =>
  execFileSync("docker", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
  });

/** sha256 of every file under `root` in the image, as a Map path → checksum. */
function checksums(image, root) {
  const out = run([
    "run",
    "--rm",
    "--network",
    "none",
    "--user",
    "0",
    "--entrypoint",
    "find",
    image,
    root,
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

let failed = false;
for (const name of names) {
  const target = TARGETS[name];
  if (!target) {
    console.log(`FAIL  unknown target ${name}; one of ${Object.keys(TARGETS).join(", ")}`);
    process.exit(1);
  }
  const rebuilt = `schemaforge/${name}:repro`;
  console.log(`Rebuilding ${target.image} without cache as ${rebuilt} …`);
  run(["build", "--no-cache", "-q", "-f", target.dockerfile, "-t", rebuilt, "."]);
  const a = checksums(target.image, target.root);
  const b = checksums(rebuilt, target.root);
  run(["image", "rm", rebuilt]);
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort();
  const differing = paths.filter((p) => a.get(p) !== b.get(p));
  if (differing.length > 0) {
    failed = true;
    for (const p of differing.slice(0, 20)) {
      console.log(`FAIL  ${name} ${p}: ${a.get(p) ?? "(missing)"} vs ${b.get(p) ?? "(missing)"}`);
    }
    if (differing.length > 20) console.log(`FAIL  ${name}: … and ${differing.length - 20} more`);
  } else {
    console.log(
      `PASS  ${name}: ${paths.length} files under ${target.root} are identical in both builds`,
    );
  }
}
process.exit(failed ? 1 : 0);
