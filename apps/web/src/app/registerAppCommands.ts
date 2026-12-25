/**
 * Registers every editor command (T098, FR-090): each essential action is a command, so it is
 * reachable from the command palette and, where listed, a shortcut (contracts/ui-commands.md).
 */
import { dataGridStore } from "./data/store";
import { actionTableId, registerCanvasActions } from "./registerCanvasActions";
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
  sandbox?: { request(): void; openHistory(): void; tryApi?(): void; worksheet?(): void };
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
    // Feature 010 (FR-010, FR-043): the data grid for the selected or focused table, and the
    // sandbox check of the saved revision's rows (server projects only).
    registry.register({
      id: "data.edit",
      title: "Edit data…",
      shortcuts: [],
      scope: "global",
      isEnabled: () => actionTableId(editor) !== null,
      run: () => {
        const tableId = actionTableId(editor);
        if (tableId) dataGridStore.getState().open(tableId);
      },
    }),
    // Feature 011 (FR-001, FR-010): for the grid's table, else the selected or focused one.
    registry.register({
      id: "data.importCsv",
      title: "Import CSV into table…",
      shortcuts: [],
      scope: "global",
      isEnabled: () => (dataGridStore.getState().tableId ?? actionTableId(editor)) !== null,
      run: () => {
        const tableId = dataGridStore.getState().tableId ?? actionTableId(editor);
        if (tableId) dataGridStore.getState().openCsv(tableId);
      },
    }),
    registry.register({
      id: "data.generate",
      title: "Generate sample rows…",
      shortcuts: [],
      scope: "global",
      isEnabled: () => editor.getState().model.schema.tables.length > 0,
      run: () =>
        dataGridStore
          .getState()
          .openGenerate(dataGridStore.getState().tableId ?? actionTableId(editor)),
    }),
    registry.register({
      id: "data.checkInSandbox",
      title: "Check data in sandbox",
      shortcuts: [],
      scope: "global",
      isEnabled: () => sandbox !== undefined && source.getState().source.kind === "server",
      run: () => {
        if (!sandbox || source.getState().source.kind !== "server") {
          ui.getState().openAlert({
            title: "Check data in sandbox",
            message:
              "The sandbox runs a saved project. Sign in and save the model as a project first.",
          });
          return;
        }
        dataGridStore.getState().close();
        sandbox.request();
      },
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
