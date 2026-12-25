/**
 * "Run in sandbox" (feature 005, T049; contracts/editor-ui.md §1): enabled for a server project
 * that isn't archived. A local model or a signed-out editor has no server project, so the command
 * never runs there (FR-006).
 */
import type { CommandRegistry } from "@/app/commands";
import type { DocumentSourceStore } from "@/app/projects/documentSource";
import { canRunInSandbox } from "./sandboxController";

/**
 * `request` and `openHistory` are the sandbox controller's: the first asks about unsaved changes,
 * then runs; the second opens the project's runs (FR-025), also for an archived project.
 */
export function registerSandboxCommands(
  registry: CommandRegistry,
  actions: { request(): void; openHistory(): void; tryApi?(): void; worksheet?(): void },
  source: DocumentSourceStore,
): () => void {
  const offs = [
    registry.register({
      id: "sandbox.run",
      title: "Run in sandbox",
      shortcuts: [],
      scope: "global",
      isEnabled: () => canRunInSandbox(source),
      run: () => actions.request(),
    }),
    registry.register({
      id: "sandbox.history",
      title: "Sandbox runs…",
      shortcuts: [],
      scope: "global",
      isEnabled: () => source.getState().source.kind === "server",
      run: () => actions.openHistory(),
    }),
    // Feature 013: "Try API…" starts a sandbox API session for the saved revision.
    registry.register({
      id: "sandbox.tryApi",
      title: "Try API…",
      shortcuts: [],
      scope: "global",
      isEnabled: () => actions.tryApi !== undefined && canRunInSandbox(source),
      run: () => actions.tryApi?.(),
    }),
    // Feature 018: "SQL Worksheet…" starts a read-only worksheet session for the saved revision.
    registry.register({
      id: "sandbox.worksheet",
      title: "SQL Worksheet…",
      shortcuts: [],
      scope: "global",
      isEnabled: () => actions.worksheet !== undefined && canRunInSandbox(source),
      run: () => actions.worksheet?.(),
    }),
  ];
  return () => offs.forEach((off) => off());
}
