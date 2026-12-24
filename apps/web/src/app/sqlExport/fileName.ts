import { schemaFileName, type SchemaSource } from "@/domain/export/fileName";

/**
 * Download name for generated SQL (FR-003; feature 017 FR-009): the sanitized schema name plus
 * `.sql`, or `schema.sql` when the schema has no name (a never-saved model).
 */
export function sqlFileName(source: SchemaSource): string {
  return schemaFileName(source, "sql");
}
