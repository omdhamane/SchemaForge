/**
 * Keyboard shortcuts dialog (T097, FR-092, FR-093). Opened with `?` (canvas focused) or the header
 * help button. Generated from the command registry, so it always matches the shortcuts that work.
 * Holds the session toggle for single-character shortcuts (WCAG 2.1.4).
 */
import { useMemo } from "react";
import { useStore } from "zustand";
import { commandRegistry } from "@/app/commands";
import { settingsStore } from "@/app/settings";
import {
  detectPlatform,
  formatShortcut,
  isCharacterShortcut,
  parseShortcut,
} from "@/app/shortcuts";
import { useUi, useUiStoreApi } from "@/app/ui";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

export function ShortcutsDialog() {
  const ui = useUiStoreApi();
  const open = useUi((s) => s.shortcutsOpen);
  const singleKey = useStore(settingsStore, (s) => s.singleKeyShortcuts);
  const platform = detectPlatform();

  const rows = useMemo(
    () => (open ? commandRegistry.list().filter((command) => command.shortcuts.length > 0) : []),
    [open],
  );

  return (
    <Dialog open={open} onOpenChange={(next) => ui.getState().setShortcutsOpen(next)}>
      <DialogContent
        className="max-h-[85vh] grid-rows-[auto_auto_auto_minmax(0,1fr)] sm:max-w-xl"
        onCloseAutoFocus={(event) => {
          const target = ui.getState().dialogReturnFocus;
          if (target?.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogTitle className="text-base font-semibold text-ink">Keyboard shortcuts</DialogTitle>
        <DialogDescription className="text-muted-foreground">
          Ctrl/Cmd+K opens the command palette, which lists every command. Single-key shortcuts work
          only while the canvas has focus.
        </DialogDescription>
        <label className="flex items-start gap-2 text-sm text-ink">
          <input
            type="checkbox"
            checked={singleKey}
            onChange={(event) =>
              settingsStore.getState().setSingleKeyShortcuts(event.target.checked)
            }
            className="mt-0.5 size-4 accent-sf-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          />
          <span>
            Single-key shortcuts
            <span className="block text-xs text-muted-foreground">
              T, C, R, +, −, 0 and ? on the canvas. Turn off if you use speech input or press keys
              by accident.
            </span>
          </span>
        </label>
        {/* Scrollable, so it must be keyboard-focusable (WCAG 2.1.1, axe scrollable-region-focusable). */}
        <div
          role="region"
          aria-label="Shortcut list"
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className="min-h-0 overflow-y-auto focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Commands and their shortcuts</caption>
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th scope="col" className="py-1.5 pr-3 font-semibold">
                  Action
                </th>
                <th scope="col" className="py-1.5 font-semibold">
                  Shortcut
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((command) => {
                const canvasOnly =
                  command.scope === "canvas" ||
                  command.shortcuts.every((s) => isCharacterShortcut(parseShortcut(s)));
                return (
                  <tr key={command.id} className="border-b border-border/60 align-top">
                    <td className="py-1.5 pr-3 text-ink">
                      {command.title}
                      {canvasOnly ? (
                        <span className="ml-1 text-xs text-muted-foreground">(canvas)</span>
                      ) : null}
                    </td>
                    <td className="py-1.5 whitespace-nowrap">
                      {command.shortcuts.map((shortcut, index) => (
                        <span key={shortcut}>
                          {index > 0 ? <span className="text-muted-foreground"> or </span> : null}
                          <kbd className="rounded border border-border bg-muted px-1 font-sans text-xs text-ink">
                            {formatShortcut(shortcut, platform)}
                          </kbd>
                        </span>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
