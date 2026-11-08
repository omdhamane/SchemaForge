/**
 * Writes the Caddyfile security-header snippet generated from policy.json (feature 002, T010).
 * Used by apps/web/Dockerfile at image build time, so the container cannot hold a hand-edited copy.
 *
 * Usage: node apps/web/security/render-caddy-snippet.ts <output-path>
 * (Node 24 runs this TypeScript file directly through built-in type stripping.)
 */
import { writeFileSync } from "node:fs";
import { renderCaddySnippet } from "./policy.ts";

const output = process.argv[2];
if (!output) {
  console.error("Usage: node render-caddy-snippet.ts <output-path>");
  process.exit(2);
}
try {
  writeFileSync(output, renderCaddySnippet());
  console.log(`Wrote ${output}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
