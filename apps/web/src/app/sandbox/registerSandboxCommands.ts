/**
 * "Run in sandbox" (feature 005, T049; contracts/editor-ui.md §1): enabled for a server project
 * that isn't archived. A local model or a signed-out editor has no server project, so the command
 * never runs there (FR-006).
 */
import type { CommandRegistry } from "@/app/commands";
import type { DocumentSourceStore } from "@/app/projects/documentSource";
import { canRunInSandbox } from "./sandboxController";

/** `request` is the sandbox controller's (it asks about unsaved changes, then runs). */
export function registerSandboxCommands(
  registry: CommandRegistry,
  request: () => void,
  source: DocumentSourceStore,
): () => void {
  return registry.register({
    id: "sandbox.run",
    title: "Run in sandbox",
    shortcuts: [],
    scope: "global",
    isEnabled: () => canRunInSandbox(source),
    run: () => request(),
  });
}
