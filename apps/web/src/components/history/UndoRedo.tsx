/**
 * Undo and Redo buttons and the polite announcement (feature 006, T019; FR-011, FR-013). The
 * buttons run the registered commands and are disabled when there is nothing to undo or redo, or
 * while the project is read-only. The announcement must sit outside the header landmark (its
 * status is the save status).
 */
import { Redo2, Undo2 } from "lucide-react";
import { useStore } from "zustand";
import { commandRegistry, type CommandId } from "@/app/commands";
import { historyAnnouncer } from "@/app/history/announcer";
import { ariaKeyShortcuts, detectPlatform, formatShortcut } from "@/app/shortcuts";
import { selectCanRedo, selectCanUndo, useEditor } from "@/app/store";

function HistoryButton({
  command,
  label,
  enabled,
  className,
  children,
}: {
  command: CommandId;
  label: string;
  enabled: boolean;
  className: string;
  children: React.ReactNode;
}) {
  const descriptor = commandRegistry.get(command);
  const platform = detectPlatform();
  const shortcuts = descriptor?.shortcuts ?? [];
  const shortcut = shortcuts[0];
  return (
    <button
      type="button"
      aria-label={label}
      aria-keyshortcuts={ariaKeyShortcuts(shortcuts, platform)}
      title={shortcut ? `${label} (${formatShortcut(shortcut, platform)})` : label}
      disabled={!enabled || descriptor === undefined}
      onClick={() => commandRegistry.run(command)}
      className={className}
    >
      {children}
    </button>
  );
}

export function UndoRedoButtons({ className }: { className: string }) {
  const canUndo = useEditor(selectCanUndo);
  const canRedo = useEditor(selectCanRedo);
  return (
    <div role="group" aria-label="Undo and redo" className="flex items-center gap-1">
      <HistoryButton command="model.undo" label="Undo" enabled={canUndo} className={className}>
        <Undo2 aria-hidden="true" className="size-4" />
      </HistoryButton>
      <HistoryButton command="model.redo" label="Redo" enabled={canRedo} className={className}>
        <Redo2 aria-hidden="true" className="size-4" />
      </HistoryButton>
    </div>
  );
}

export function HistoryAnnouncement() {
  const { message, id } = useStore(historyAnnouncer);
  return (
    <p role="status" aria-live="polite" className="sr-only" data-testid="history-announcement">
      <span key={id}>{message}</span>
    </p>
  );
}
