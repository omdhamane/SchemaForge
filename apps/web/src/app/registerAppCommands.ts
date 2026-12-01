/**
 * Registers every editor command (T098, FR-090): each essential action is a command, so it is
 * reachable from the command palette and, where listed, a shortcut (contracts/ui-commands.md).
 */
import { registerCanvasActions } from "./registerCanvasActions";
import { registerCanvasKeyboardCommands } from "./canvasKeyboard";
import type { CommandRegistry } from "./commands";
import { registerCoreCommands } from "./registerCoreCommands";
import { registerFileCommands, type FileActions } from "./registerFileCommands";
import { registerHelpCommands } from "./registerHelpCommands";
import { registerHistoryCommands } from "./registerHistoryCommands";
import { registerModelCommands } from "./registerModelCommands";
import { registerNavigationCommands, type NavigationActions } from "./registerNavigationCommands";
import { createDocumentSourceStore, type DocumentSourceStore } from "./projects/documentSource";
import { registerProjectCommands } from "./registerProjectCommands";
import { registerSandboxCommands } from "./sandbox/registerSandboxCommands";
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
  /**
   * "Save to file…" and "Revision history…" (feature 004). Without them, Save to file is the local
   * Save as and the history is never enabled (tests of MVP 1 behaviour).
   */
  projects?: {
    source: DocumentSourceStore;
    saveToFile(): Promise<void>;
    openHistory(): void;
  };
  /** "Run in sandbox" (feature 005); without it the command is never enabled. */
  sandbox?: { request(): void; openHistory(): void };
  /** "Import SQL…" (feature 007); without it the command does nothing. */
  sqlImport?: { open(): void };
  /** "Export image…" (feature 008); without it the command does nothing. */
  exportImage?: { open(): void };
  /** "Projects" from the editor (feature 006); without it the command does nothing. */
  navigation?: NavigationActions;
}

export function registerAppCommands({
  registry,
  editor,
  ui,
  settings,
  fileActions,
  sqlExport,
  projects,
  sandbox,
  navigation,
  sqlImport,
  exportImage,
}: AppCommandDeps): () => void {
  const source = projects?.source ?? createDocumentSourceStore();
  const offs = [
    registerCoreCommands(registry),
    registerModelCommands(registry, editor, ui),
    registerHistoryCommands(registry, editor),
    registerNavigationCommands(registry, navigation ?? { goToProjects: () => undefined }),
    registry.register({
      id: "model.importSql",
      title: "Import SQL…",
      shortcuts: [],
      scope: "global",
      run: () => sqlImport?.open(),
    }),
    registry.register({
      id: "export.image",
      title: "Export image…",
      shortcuts: ["Mod+Alt+E"],
      scope: "global",
      run: () => exportImage?.open(),
    }),
    registerCanvasKeyboardCommands(registry, editor),
    registerCanvasActions(registry, editor, ui),
    registerViewCommands(registry, editor, ui),
    registerFileCommands(registry, fileActions, ui),
    registerHelpCommands(registry, ui, settings),
    ...(sqlExport ? [registerSqlCommands(registry, sqlExport)] : []),
    registerProjectCommands(
      registry,
      projects ?? { saveToFile: () => fileActions.save(true), openHistory: () => undefined },
      source,
      ui,
    ),
    registerSandboxCommands(
      registry,
      sandbox ?? { request: () => undefined, openHistory: () => undefined },
      sandbox ? source : createDocumentSourceStore(),
    ),
  ];
  return () => offs.forEach((off) => off());
}
