/**
 * Download names for exported images (feature 008, FR-023): the local file name without
 * `.schemaforge.json` / `.json`, else the server project's name, else `untitled`. Characters that
 * file systems refuse become `_`.
 */
export type ImageSource =
  { kind: "local"; fileName: string | null } | { kind: "server"; projectName: string };

/** Windows' reserved characters and the C0 controls (U+0000 – U+001F) and DEL. */
function forbidden(ch: string): boolean {
  const code = ch.codePointAt(0)!;
  return code < 0x20 || code === 0x7f || '/\\:*?"<>|'.includes(ch);
}

/** The base name (without extension) for `source`. */
export function imageBaseName(source: ImageSource): string {
  const raw =
    source.kind === "server"
      ? source.projectName
      : (source.fileName ?? "").replace(/\.schemaforge\.json$/i, "").replace(/\.json$/i, "");
  const cleaned = [...raw]
    .map((ch) => (forbidden(ch) ? "_" : ch))
    .join("")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  return cleaned || "untitled";
}

export function imageFileName(source: ImageSource, format: "svg" | "png"): string {
  return `${imageBaseName(source)}.${format}`;
}
