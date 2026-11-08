/**
 * Download name for generated SQL (FR-003): the model file name without its extension plus
 * `.sql`, or `untitled.sql` for a model that was never saved. SchemaForge files are usually named
 * `<name>.schemaforge.json`; that double extension is removed as a whole.
 */
export function sqlFileName(modelFileName: string | null): string {
  if (!modelFileName) return "untitled.sql";
  const base = modelFileName.replace(/\.schemaforge\.json$/i, "").replace(/\.json$/i, "");
  return `${base || "untitled"}.sql`;
}
