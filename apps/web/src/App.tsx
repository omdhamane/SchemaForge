/**
 * Application root: the editor shell plus the global keyboard-shortcut listener (FR-090).
 */
import { useEffect } from "react";
import { commandRegistry } from "@/app/commands";
import { registerCoreCommands } from "@/app/registerCoreCommands";
import { registerModelCommands } from "@/app/registerModelCommands";
import { settingsStore } from "@/app/settings";
import { createShortcutDispatcher } from "@/app/shortcuts";
import { editorStore } from "@/app/store";
import { uiStore } from "@/app/ui";
import { ConfirmDeleteDialog } from "@/components/dialogs/ConfirmDeleteDialog";
import { CreateRelationshipDialog } from "@/components/dialogs/CreateRelationshipDialog";
import { AppShell } from "@/components/shell/AppShell";

// Registered once at module load, before the first render, so controls know which commands exist.
registerCoreCommands(commandRegistry);
registerModelCommands(commandRegistry, editorStore, uiStore);

const dispatcher = createShortcutDispatcher({ registry: commandRegistry, settings: settingsStore });

export function App() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      dispatcher.handleKeyDown(event);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <>
      <AppShell />
      <ConfirmDeleteDialog />
      <CreateRelationshipDialog />
    </>
  );
}
