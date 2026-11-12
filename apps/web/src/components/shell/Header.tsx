/**
 * Navy application header (T031, T077, FR-001): product name, Open/Save, Generate SQL (feature
 * 003), the account menu (feature 004, FR-006), the File menu (New,
 * Open, Save, Save as) with shortcuts, the current file name and unsaved state, validation status,
 * and help. Buttons run registered commands and are disabled until a command is registered.
 */
import {
  ChevronDown,
  CircleHelp,
  FileCode,
  FlaskConical,
  FolderOpen,
  History,
  Save,
} from "lucide-react";
import type { ReactNode } from "react";
import { useStore } from "zustand";
import { commandRegistry, type CommandId } from "@/app/commands";
import { appNavigation } from "@/app/navigation";
import { appAutosave } from "@/app/projects/appProjects";
import { appDocumentSource } from "@/app/projects/documentSource";
import { appSession } from "@/app/session/sessionStore";
import { ariaKeyShortcuts, detectPlatform, formatShortcut } from "@/app/shortcuts";
import { selectIsDirty, useEditor } from "@/app/store";
import { uiStore } from "@/app/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ValidationStatus } from "@/components/validation/ValidationStatus";
import { SaveStatus } from "./ProjectStatus";
import { UserMenu } from "./UserMenu";

const FILE_MENU: Array<{ command: CommandId; label: string }> = [
  { command: "model.new", label: "New model" },
  { command: "model.open", label: "Open…" },
  { command: "model.save", label: "Save" },
  { command: "model.saveAs", label: "Save as…" },
  { command: "model.saveToFile", label: "Save to file…" },
  { command: "sandbox.run", label: "Run in sandbox" },
  { command: "sandbox.history", label: "Sandbox runs…" },
];

const headerButtonClass = [
  "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium",
  "text-header-foreground hover:bg-header-hover",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring-on-dark",
  "disabled:cursor-not-allowed disabled:opacity-60",
].join(" ");

function FileMenu() {
  const platform = detectPlatform();
  return (
    // Non-modal, like the WAI-ARIA menu button pattern: a modal menu sets aria-hidden on the rest
    // of the page while its controls stay focusable (axe aria-hidden-focus). Focus still moves into
    // the menu, Escape returns it to the trigger, and an outside click closes it.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger aria-label="File menu" className={headerButtonClass}>
        File
        <ChevronDown aria-hidden="true" className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        {FILE_MENU.map(({ command, label }) => {
          const shortcut = commandRegistry.get(command)?.shortcuts[0];
          return (
            <DropdownMenuItem
              key={command}
              disabled={
                commandRegistry.get(command) === undefined ||
                commandRegistry.get(command)?.isEnabled?.() === false
              }
              aria-keyshortcuts={ariaKeyShortcuts(
                commandRegistry.get(command)?.shortcuts ?? [],
                platform,
              )}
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

function DocumentName() {
  const fileName = useStore(uiStore, (s) => s.fileName);
  const dirty = useEditor(selectIsDirty);
  const source = useStore(appDocumentSource, (s) => s.source);
  if (source.kind === "server") {
    // A server project: its name and the save status (feature 004, contracts/editor-ui.md §4).
    return (
      <div className="flex min-w-0 items-center gap-3 text-sm">
        <span className="truncate font-medium" title={source.name}>
          {source.name}
        </span>
        <SaveStatus autosave={appAutosave} />
      </div>
    );
  }
  return (
    <p className="flex min-w-0 items-center gap-2 text-sm">
      <span className="truncate" title={fileName ?? "untitled.schemaforge.json"}>
        {fileName ?? "untitled.schemaforge.json"}
      </span>
      {dirty ? (
        <span className="shrink-0 rounded bg-header-hover px-1.5 py-0.5 text-xs">
          Unsaved changes
        </span>
      ) : null}
    </p>
  );
}

/** "Revision history…" for a server project (feature 004, T086). */
function HistoryButton() {
  const server = useStore(appDocumentSource, (s) => s.source.kind === "server");
  if (!server) return null;
  return (
    <button
      type="button"
      className={headerButtonClass}
      onClick={() => commandRegistry.run("project.history")}
    >
      <History aria-hidden="true" className="size-4" />
      History
    </button>
  );
}

/** "Run in sandbox" next to History, for a server project that isn't archived (feature 005, T049). */
function SandboxButton() {
  const runnable = useStore(
    appDocumentSource,
    (s) => s.source.kind === "server" && !s.source.archived,
  );
  if (!runnable) return null;
  return (
    <button
      type="button"
      className={headerButtonClass}
      onClick={() => commandRegistry.run("sandbox.run")}
    >
      <FlaskConical aria-hidden="true" className="size-4" />
      Run in sandbox
    </button>
  );
}

function HeaderButton({
  command,
  label,
  icon,
  iconOnly = false,
}: {
  command: CommandId;
  label: string;
  icon: ReactNode;
  iconOnly?: boolean;
}) {
  const descriptor = commandRegistry.get(command);
  const platform = detectPlatform();
  const shortcut = descriptor?.shortcuts[0];
  return (
    <button
      type="button"
      aria-label={iconOnly ? label : undefined}
      aria-keyshortcuts={ariaKeyShortcuts(descriptor?.shortcuts ?? [], platform)}
      title={shortcut ? `${label} (${formatShortcut(shortcut, platform)})` : label}
      disabled={descriptor === undefined}
      onClick={() => commandRegistry.run(command)}
      className={headerButtonClass}
    >
      {icon}
      {iconOnly ? null : label}
    </button>
  );
}

export function Header() {
  return (
    <header
      data-region="header"
      tabIndex={-1}
      className="flex h-12 shrink-0 items-center gap-4 bg-header px-4 text-header-foreground focus:outline-none"
    >
      <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight">
        <span aria-hidden="true" className="inline-block size-2.5 rounded-sm bg-header-accent" />
        SchemaForge
      </h1>

      <nav aria-label="File" className="flex items-center gap-1">
        <FileMenu />
        <HeaderButton
          command="model.open"
          label="Open"
          icon={<FolderOpen aria-hidden="true" className="size-4" />}
        />
        <HeaderButton
          command="model.save"
          label="Save"
          icon={<Save aria-hidden="true" className="size-4" />}
        />
        <HeaderButton
          command="sql.generate"
          label="Generate SQL"
          icon={<FileCode aria-hidden="true" className="size-4" />}
        />
      </nav>

      <DocumentName />

      <div className="ml-auto flex items-center gap-3">
        <ValidationStatus />
        <HistoryButton />
        <SandboxButton />
        <HeaderButton
          command="help.shortcuts"
          label="Keyboard shortcuts"
          iconOnly
          icon={<CircleHelp aria-hidden="true" className="size-4" />}
        />
        <UserMenu
          session={appSession}
          navigate={(path) => appNavigation.getState().navigate(path)}
        />
      </div>
    </header>
  );
}
