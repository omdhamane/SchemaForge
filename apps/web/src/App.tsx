/**
 * Application root: the editor shell plus the global keyboard-shortcut listener (FR-090).
 */
import { useEffect } from "react";
import { commandRegistry } from "@/app/commands";
import { registerCoreCommands } from "@/app/registerCoreCommands";
import { createFileService } from "@/app/fileService/fileService";
import { createFileActions, registerFileCommands } from "@/app/registerFileCommands";
import { registerModelCommands } from "@/app/registerModelCommands";
import { registerViewCommands } from "@/app/registerViewCommands";
import { createUnsavedGuard } from "@/app/unsavedGuard";
import { settingsStore } from "@/app/settings";
import { createShortcutDispatcher } from "@/app/shortcuts";
import { editorStore } from "@/app/store";
import { uiStore } from "@/app/ui";
import { ConfirmDeleteDialog } from "@/components/dialogs/ConfirmDeleteDialog";
import { CreateRelationshipDialog } from "@/components/dialogs/CreateRelationshipDialog";
import { MessageDialog } from "@/components/dialogs/MessageDialog";
import { UnsavedChangesDialog } from "@/components/dialogs/UnsavedChangesDialog";
import { AppShell } from "@/components/shell/AppShell";

// Registered once at module load, before the first render, so controls know which commands exist.
registerCoreCommands(commandRegistry);
registerModelCommands(commandRegistry, editorStore, uiStore);
registerViewCommands(commandRegistry, editorStore, uiStore);
const unsavedGuard = createUnsavedGuard(editorStore, uiStore);
registerFileCommands(
  commandRegistry,
  createFileActions({
    editor: editorStore,
    ui: uiStore,
    files: createFileService(window),
    confirmDiscard: unsavedGuard.confirmDiscard,
  }),
);

const dispatcher = createShortcutDispatcher({ registry: commandRegistry, settings: settingsStore });

export function App() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      dispatcher.handleKeyDown(event);
    };
    window.addEventListener("keydown", onKeyDown);
    const removeBeforeUnload = unsavedGuard.installBeforeUnload(window);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      removeBeforeUnload();
    };
  }, []);

  return (
    <>
      <AppShell />
      <ConfirmDeleteDialog />
      <CreateRelationshipDialog />
      <UnsavedChangesDialog />
      <MessageDialog />
    </>
  );
}
