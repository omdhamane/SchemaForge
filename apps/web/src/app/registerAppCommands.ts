/**
 * Registers every editor command (T098, FR-090): each essential action is a command, so it is
 * reachable from the command palette and, where listed, a shortcut (contracts/ui-commands.md).
 */
import { registerCanvasKeyboardCommands } from "./canvasKeyboard";
import type { CommandRegistry } from "./commands";
import { registerCoreCommands } from "./registerCoreCommands";
import { registerFileCommands, type FileActions } from "./registerFileCommands";
import { registerHelpCommands } from "./registerHelpCommands";
import { registerModelCommands } from "./registerModelCommands";
import { registerSqlCommands } from "./registerSqlCommands";
import { registerViewCommands } from "./registerViewCommands";
import type { SettingsStore } from "./settings";
import type { EditorStore } from "./store";
import type { UiStore } from "./ui";

export interface AppCommandDeps {
  registry: CommandRegistry;
  editor: EditorStore;
  ui: UiStore;
  settings: SettingsStore;
  fileActions: FileActions;
  /** "Generate SQL" (feature 003); omitted in tests that don't need it. */
  sqlExport?: { generate(): Promise<void> };
}

export function registerAppCommands({
  registry,
  editor,
  ui,
  settings,
  fileActions,
  sqlExport,
}: AppCommandDeps): () => void {
  const offs = [
    registerCoreCommands(registry),
    registerModelCommands(registry, editor, ui),
    registerCanvasKeyboardCommands(registry, editor),
    registerViewCommands(registry, editor, ui),
    registerFileCommands(registry, fileActions, ui),
    registerHelpCommands(registry, ui, settings),
    ...(sqlExport ? [registerSqlCommands(registry, sqlExport)] : []),
  ];
  return () => offs.forEach((off) => off());
}
