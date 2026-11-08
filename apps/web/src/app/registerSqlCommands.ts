/**
 * `sql.generate` (feature 003, FR-001): header button, command palette and Ctrl/Cmd+Alt+G
 * (Ctrl/Cmd+Shift+G is the browser's "find previous"). Always enabled: a model with errors gets
 * the engine's refusal as feedback.
 */
import type { CommandRegistry } from "./commands";

export function registerSqlCommands(
  registry: CommandRegistry,
  sqlExport: { generate(): Promise<void> },
): () => void {
  return registry.register({
    id: "sql.generate",
    title: "Generate SQL",
    shortcuts: ["Mod+Alt+G"],
    scope: "global",
    run: () => {
      sqlExport.generate().catch((error: unknown) => console.error(error));
    },
  });
}
