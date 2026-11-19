/**
 * `nav.projects` (feature 006, T025; FR-003, contracts/ui-commands.md): back to the dashboard
 * from the editor. For a local model with unsaved changes it asks first; a server project's
 * changes are saved by autosave.
 */
import type { CommandRegistry } from "./commands";

export interface NavigationActions {
  goToProjects(): void | Promise<void>;
}

export function registerNavigationCommands(
  registry: CommandRegistry,
  navigation: NavigationActions,
): () => void {
  return registry.register({
    id: "nav.projects",
    title: "Go to projects",
    shortcuts: [],
    scope: "global",
    run: () => void navigation.goToProjects(),
  });
}
