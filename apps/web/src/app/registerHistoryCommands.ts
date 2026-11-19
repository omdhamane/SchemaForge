/**
 * Undo and redo (feature 006, T019; FR-010 – FR-015, contracts/ui-commands.md):
 * - `model.undo` (Mod+Z) and `model.redo` (Mod+Shift+Z; Ctrl+Y on Windows and Linux);
 * - both leave their shortcuts to a text field's own undo while one has focus (`yieldToTextEntry`);
 * - each announces what it did ("Undid: rename table customer"), or that there is nothing to do.
 */
import type { CommandRegistry } from "./commands";
import { historyAnnouncer, type HistoryAnnouncer } from "./history/announcer";
import { detectPlatform } from "./shortcuts";
import type { EditorStore } from "./store";

export function registerHistoryCommands(
  registry: CommandRegistry,
  editor: EditorStore,
  announcer: HistoryAnnouncer = historyAnnouncer,
): () => void {
  const say = (text: string) => announcer.getState().announce(text);
  const unavailable = () => editor.getState().readOnlyReason;
  const offs = [
    registry.register({
      id: "model.undo",
      title: "Undo",
      shortcuts: ["Mod+Z"],
      scope: "global",
      yieldToTextEntry: true,
      run: () => {
        const reason = unavailable();
        if (reason !== null) return say(reason);
        const label = editor.getState().undo();
        say(label === null ? "Nothing to undo" : `Undid: ${label}`);
      },
    }),
    registry.register({
      id: "model.redo",
      title: "Redo",
      shortcuts: detectPlatform() === "mac" ? ["Mod+Shift+Z"] : ["Mod+Shift+Z", "Mod+Y"],
      scope: "global",
      yieldToTextEntry: true,
      run: () => {
        const reason = unavailable();
        if (reason !== null) return say(reason);
        const label = editor.getState().redo();
        say(label === null ? "Nothing to redo" : `Redid: ${label}`);
      },
    }),
  ];
  return () => offs.forEach((off) => off());
}
