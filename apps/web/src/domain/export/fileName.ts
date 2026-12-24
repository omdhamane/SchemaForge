/**
 * Download names (feature 008 FR-023; feature 017 FR-009): every download defaults to the schema
 * name — the server project's name, else the local file name without `.schemaforge.json` /
 * `.json` — sanitized for Windows, falling back to `schema`, plus the right extension. The save
 * dialog still lets the user rename; this is only the suggestion.
 */
export type SchemaSource =
  { kind: "local"; fileName: string | null } | { kind: "server"; projectName: string };
/** Feature 008 name for {@link SchemaSource}. */
export type ImageSource = SchemaSource;

export const FALLBACK_SCHEMA_NAME = "schema";
export const MAX_SCHEMA_NAME_LENGTH = 100;

/** Windows' reserved characters and the C0 controls (U+0000 – U+001F) and DEL. */
function forbidden(ch: string): boolean {
  const code = ch.codePointAt(0)!;
  return code < 0x20 || code === 0x7f || '/\\:*?"<>|'.includes(ch);
}

const trim = (text: string) => text.replace(/^\s+|[\s.]+$/g, "");

/**
 * `raw` made safe as a Windows file name: reserved characters and controls removed, surrounding
 * whitespace (and trailing dots, which Windows drops) trimmed, at most 100 characters; empty
 * becomes `schema`.
 */
export function sanitizeSchemaName(raw: string | null | undefined): string {
  const removed = [...(raw ?? "")].filter((ch) => !forbidden(ch)).join("");
  const cut = [...trim(removed)].slice(0, MAX_SCHEMA_NAME_LENGTH).join("");
  return trim(cut) || FALLBACK_SCHEMA_NAME;
}

/** The schema name of `source`, before sanitizing. */
export function rawSchemaName(source: SchemaSource): string {
  return source.kind === "server"
    ? source.projectName
    : (source.fileName ?? "").replace(/\.schemaforge\.json$/i, "").replace(/\.json$/i, "");
}

/** The sanitized base name (without extension) for `source`. */
export function schemaBaseName(source: SchemaSource): string {
  return sanitizeSchemaName(rawSchemaName(source));
}

/** `<schema name>.<extension>`; `extension` without the leading dot (`sql`, `openapi.json`, …). */
export function schemaFileName(source: SchemaSource, extension: string): string {
  return `${schemaBaseName(source)}.${extension}`;
}

/** Feature 008 name for {@link schemaBaseName}. */
export const imageBaseName = schemaBaseName;

export function imageFileName(source: SchemaSource, format: "svg" | "png"): string {
  return schemaFileName(source, format);
}
