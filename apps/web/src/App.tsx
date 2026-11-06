/**
 * Application root: the editor shell plus the global keyboard-shortcut listener (FR-090).
 */
import { useEffect } from "react";
import { commandRegistry } from "@/app/commands";
import { createFileService } from "@/app/fileService/fileService";
import { registerAppCommands } from "@/app/registerAppCommands";
import { createFileActions } from "@/app/registerFileCommands";
import { createUnsavedGuard } from "@/app/unsavedGuard";
import { settingsStore } from "@/app/settings";
import { createShortcutDispatcher } from "@/app/shortcuts";
import { editorStore } from "@/app/store";
import { uiStore } from "@/app/ui";
import { CommandPalette } from "@/components/CommandPalette";
import { ConfirmDeleteDialog } from "@/components/dialogs/ConfirmDeleteDialog";
import { CreateRelationshipDialog } from "@/components/dialogs/CreateRelationshipDialog";
import { MessageDialog } from "@/components/dialogs/MessageDialog";
import { ShortcutsDialog } from "@/components/dialogs/ShortcutsDialog";
import { UnsavedChangesDialog } from "@/components/dialogs/UnsavedChangesDialog";
import { AppShell } from "@/components/shell/AppShell";

// Registered once at module load, before the first render, so controls know which commands exist.
const unsavedGuard = createUnsavedGuard(editorStore, uiStore);
registerAppCommands({
  registry: commandRegistry,
  editor: editorStore,
  ui: uiStore,
  settings: settingsStore,
  fileActions: createFileActions({
    editor: editorStore,
    ui: uiStore,
    files: createFileService(window),
    confirmDiscard: unsavedGuard.confirmDiscard,
  }),
});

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
      <ShortcutsDialog />
      <CommandPalette />
    </>
  );
}
