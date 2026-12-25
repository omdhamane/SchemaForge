/**
 * Command registry (T030, FR-090, FR-092). Every essential action is a command with a stable ID
 * from specs/001-visual-schema-editor/contracts/ui-commands.md, reachable from a visible control,
 * the command palette, and (optionally) shortcuts. Registrations are added by the story phases.
 */

export const COMMAND_IDS = [
  "model.new",
  "model.open",
  "model.save",
  "model.saveAs",
  // Feature 006 (T009): undo and redo; "Projects" in the header and the breadcrumb.
  "model.undo",
  "model.redo",
  "nav.projects",
  // Feature 015: the Manage schemas view.
  "nav.manageSchemas",
  // Feature 006 (US5, US6): Search Nodes, a relationship from a table or column, the Move dialog.
  "nodes.search",
  "relationship.createFrom",
  "table.moveDialog",
  // Feature 007: Import SQL (File menu, palette, dashboard).
  "model.importSql",
  // Feature 008: Export image (File menu, palette, Ctrl/Cmd+Alt+E).
  "export.image",
  // Feature 010: the data grid and the sandbox check of the rows.
  "data.edit",
  "data.checkInSandbox",
  // Feature 011: CSV import and sample rows.
  "data.importCsv",
  "data.generate",
  // Feature 004 (T077, T086, T088).
  "model.saveToFile",
  "project.history",
  // Feature 005 (T049).
  "sandbox.run",
  "sandbox.history",
  // Feature 013: Try API.
  "sandbox.tryApi",
  // Feature 018: SQL Worksheet.
  "sandbox.worksheet",
  "table.create",
  "table.rename",
  "table.delete",
  "table.move",
  "column.add",
  "column.edit",
  "column.reorder",
  "column.delete",
  "pk.set",
  "unique.add",
  "unique.edit",
  "unique.delete",
  "index.add",
  "index.edit",
  "index.delete",
  "fk.create",
  "fk.edit",
  "fk.delete",
  "canvas.focusNext",
  "canvas.focusPrev",
  "region.next",
  "region.prev",
  "settings.singleKeyShortcuts",
  "canvas.pan",
  "canvas.zoomIn",
  "canvas.zoomOut",
  "canvas.zoomReset",
  "canvas.fitView",
  "layout.auto",
  "validation.openPanel",
  "validation.focusIssue",
  "help.shortcuts",
  "sql.generate",
  "palette.open",
] as const;

export type CommandId = (typeof COMMAND_IDS)[number];

/**
 * - `global`: works anywhere (subject to text-entry rules in shortcuts.ts).
 * - `canvas`: works only while the canvas has focus.
 */
export type CommandScope = "global" | "canvas";

export interface CommandRunContext {
  shortcut?: string;
}

export interface CommandDescriptor {
  id: CommandId;
  title: string;
  /** Shortcut strings such as "Mod+S", "T", "Shift+L", "Alt+ArrowUp" (see shortcuts.ts). */
  shortcuts: readonly string[];
  scope: CommandScope;
  /** `context.shortcut` is the shortcut string that triggered the command, if any. */
  run(context?: CommandRunContext): void;
  isEnabled?(): boolean;
  /**
   * When true, the shortcut is left to the browser while focus is in an editable element, so the
   * field's own behaviour applies (undo and redo: the field's text undo; feature 006 FR-014).
   */
  yieldToTextEntry?: boolean;
}

export interface CommandRegistry {
  /** Registers a command; returns a function that unregisters it. */
  register(command: CommandDescriptor): () => void;
  get(id: CommandId): CommandDescriptor | undefined;
  list(): CommandDescriptor[];
  /** Runs the command if registered and enabled. Returns whether it ran. */
  run(id: CommandId): boolean;
}

export function createCommandRegistry(): CommandRegistry {
  const commands = new Map<CommandId, CommandDescriptor>();
  return {
    register(command) {
      if (commands.has(command.id)) {
        throw new Error(`Command ${command.id} is already registered`);
      }
      commands.set(command.id, command);
      return () => {
        if (commands.get(command.id) === command) commands.delete(command.id);
      };
    },
    get: (id) => commands.get(id),
    list: () => [...commands.values()],
    run(id) {
      const command = commands.get(id);
      if (!command || command.isEnabled?.() === false) return false;
      command.run();
      return true;
    },
  };
}

/** The application's command registry. */
export const commandRegistry: CommandRegistry = createCommandRegistry();
