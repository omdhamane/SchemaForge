/**
 * The editor bar under the app header (feature 006, T025; FR-003, FR-011, contracts/layout.md §2):
 * 48 px, white. Left: the File menu with Open and Save, the breadcrumb ("Projects / <name>", or the
 * file name for a local model) and the save status. Right: Undo and Redo, the validation status,
 * Generate SQL (primary), and for a server project History and Run in sandbox. Buttons run
 * registered commands and are disabled until their command is registered.
 */
import { ChevronDown, FileCode, FlaskConical, FolderOpen, History, Save } from "lucide-react";
import type { ReactNode } from "react";
import { useStore } from "zustand";
import { commandRegistry, type CommandId } from "@/app/commands";
import type { Autosave } from "@/app/projects/autosaveController";
import type { DocumentSourceStore } from "@/app/projects/documentSource";
import type { SessionStore } from "@/app/session/sessionStore";
import { ariaKeyShortcuts, detectPlatform, formatShortcut } from "@/app/shortcuts";
import { selectIsDirty, useEditor } from "@/app/store";
import { uiStore } from "@/app/ui";
import { UndoRedoButtons } from "@/components/history/UndoRedo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ValidationStatus } from "@/components/validation/ValidationStatus";
import { Breadcrumb } from "./Breadcrumb";
import { SaveStatus } from "./ProjectStatus";

const FILE_MENU: Array<{ command: CommandId; label: string }> = [
  { command: "model.new", label: "New model" },
  { command: "model.open", label: "Open…" },
  { command: "model.save", label: "Save" },
  { command: "model.saveAs", label: "Save as…" },
  { command: "model.saveToFile", label: "Save to file…" },
  { command: "model.importSql", label: "Import SQL…" },
  { command: "export.image", label: "Export image…" },
  { command: "sandbox.run", label: "Run in sandbox" },
  { command: "sandbox.history", label: "Sandbox runs…" },
  { command: "sandbox.tryApi", label: "Try API…" },
  { command: "sandbox.worksheet", label: "SQL Worksheet…" },
];

export const barButtonClass = [
  "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium",
  "text-ink hover:bg-muted",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
  "disabled:cursor-not-allowed disabled:opacity-60",
].join(" ");

const primaryButtonClass = [
  "inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium",
  "text-primary-foreground hover:bg-header-hover",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
  "disabled:cursor-not-allowed disabled:opacity-60",
].join(" ");

function FileMenu() {
  const platform = detectPlatform();
  return (
    // Non-modal, like the WAI-ARIA menu button pattern: a modal menu sets aria-hidden on the rest
    // of the page while its controls stay focusable (axe aria-hidden-focus). Focus still moves into
    // the menu, Escape returns it to the trigger, and an outside click closes it.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger aria-label="File menu" className={barButtonClass}>
        File
        <ChevronDown aria-hidden="true" className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        {FILE_MENU.map(({ command, label }) => {
          const descriptor = commandRegistry.get(command);
          const shortcut = descriptor?.shortcuts[0];
          return (
            <DropdownMenuItem
              key={command}
              disabled={descriptor === undefined || descriptor.isEnabled?.() === false}
              aria-keyshortcuts={ariaKeyShortcuts(descriptor?.shortcuts ?? [], platform)}
              onSelect={() => commandRegistry.run(command)}
            >
              {label}
              {shortcut ? (
                <DropdownMenuShortcut>{formatShortcut(shortcut, platform)}</DropdownMenuShortcut>
              ) : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function BarButton({
  command,
  label,
  icon,
  primary = false,
}: {
  command: CommandId;
  label: string;
  icon: ReactNode;
  primary?: boolean;
}) {
  const descriptor = commandRegistry.get(command);
  const platform = detectPlatform();
  const shortcut = descriptor?.shortcuts[0];
  return (
    <button
      type="button"
      aria-keyshortcuts={ariaKeyShortcuts(descriptor?.shortcuts ?? [], platform)}
      title={shortcut ? `${label} (${formatShortcut(shortcut, platform)})` : label}
      disabled={descriptor === undefined}
      onClick={() => commandRegistry.run(command)}
      className={primary ? primaryButtonClass : barButtonClass}
    >
      {icon}
      {label}
    </button>
  );
}

/** The save state: a server project's autosave status, or "Unsaved changes" for a local file. */
function SaveState({ source, autosave }: { source: DocumentSourceStore; autosave: Autosave }) {
  const server = useStore(source, (s) => s.source.kind === "server");
  const dirty = useEditor(selectIsDirty);
  if (server) return <SaveStatus autosave={autosave} />;
  return dirty ? (
    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs">Unsaved changes</span>
  ) : null;
}

/** History and Run in sandbox, for a server project (Run in sandbox only if not archived). */
function ServerActions({ source }: { source: DocumentSourceStore }) {
  const kind = useStore(source, (s) =>
    s.source.kind !== "server" ? "none" : s.source.archived ? "archived" : "active",
  );
  if (kind === "none") return null;
  return (
    <>
      <button
        type="button"
        className={barButtonClass}
        onClick={() => commandRegistry.run("project.history")}
      >
        <History aria-hidden="true" className="size-4" />
        History
      </button>
      {kind === "active" ? (
        <button
          type="button"
          className={barButtonClass}
          onClick={() => commandRegistry.run("sandbox.run")}
        >
          <FlaskConical aria-hidden="true" className="size-4" />
          Run in sandbox
        </button>
      ) : null}
    </>
  );
}

export function EditorBar({
  source,
  autosave,
  session,
  onProjects,
}: {
  source: DocumentSourceStore;
  autosave: Autosave;
  session: SessionStore;
  onProjects: () => void;
}) {
  const fileName = useStore(uiStore, (s) => s.fileName);
  return (
    <div className="flex h-editor-bar items-center gap-3 border-b border-sf-divider bg-surface px-4 text-ink">
      <nav aria-label="File" className="flex items-center gap-1">
        <FileMenu />
        <BarButton
          command="model.open"
          label="Open"
          icon={<FolderOpen aria-hidden="true" className="size-4" />}
        />
        <BarButton
          command="model.save"
          label="Save"
          icon={<Save aria-hidden="true" className="size-4" />}
        />
      </nav>
      <Breadcrumb
        source={source}
        session={session}
        fileName={fileName ?? "untitled.schemaforge.json"}
        onProjects={onProjects}
      />
      <SaveState source={source} autosave={autosave} />

      <div className="ml-auto flex items-center gap-2">
        <UndoRedoButtons className={barButtonClass} />
        <ValidationStatus />
        <BarButton
          command="sql.generate"
          label="Generate SQL"
          primary
          icon={<FileCode aria-hidden="true" className="size-4" />}
        />
        <ServerActions source={source} />
      </div>
    </div>
  );
}
