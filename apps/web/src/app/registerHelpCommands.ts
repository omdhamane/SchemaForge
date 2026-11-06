/**
 * Help commands (T096, T097, FR-092, FR-093, contracts/ui-commands.md):
 * - `help.shortcuts` (`?`, canvas focused; header help button anywhere) opens the shortcuts dialog.
 * - `palette.open` (Ctrl/Cmd+K, always available) opens the command palette.
 * - `settings.singleKeyShortcuts` turns single-character shortcuts on or off for this session.
 */
import type { CommandRegistry } from "./commands";
import type { SettingsStore } from "./settings";
import type { UiStore } from "./ui";

export function registerHelpCommands(
  registry: CommandRegistry,
  ui: UiStore,
  settings: SettingsStore,
): () => void {
  const offs = [
    registry.register({
      id: "help.shortcuts",
      title: "Show keyboard shortcuts",
      shortcuts: ["?"],
      scope: "global",
      run: () => ui.getState().setShortcutsOpen(true),
    }),
    registry.register({
      id: "palette.open",
      title: "Open command palette",
      shortcuts: ["Mod+K"],
      scope: "global",
      run: () => ui.getState().setPaletteOpen(true),
    }),
    registry.register({
      id: "settings.singleKeyShortcuts",
      title: "Turn single-key shortcuts on or off",
      shortcuts: [],
      scope: "global",
      run: () => {
        const { singleKeyShortcuts, setSingleKeyShortcuts } = settings.getState();
        setSingleKeyShortcuts(!singleKeyShortcuts);
      },
    }),
  ];
  return () => offs.forEach((off) => off());
}
