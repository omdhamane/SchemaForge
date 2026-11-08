/**
 * Command palette (T096, FR-090, contracts/ui-commands.md `palette.open`, Ctrl/Cmd+K). Lists every
 * registered command with its shortcut, plus a "Go to table" list. Type to filter, arrows to move,
 * Enter to run. Commands that do not apply where focus was (e.g. "Delete column" without a column)
 * are listed but disabled.
 *
 * Commands act on the element that had focus before the palette opened, so the palette closes,
 * returns focus there, and only then runs the chosen command.
 */
import { Command as CommandPrimitive } from "cmdk";
import { useMemo, useRef } from "react";
import { focusCanvasTable } from "@/app/canvasKeyboard";
import { commandRegistry, type CommandDescriptor } from "@/app/commands";
import { tablesInFocusOrder } from "@/app/canvasSelectors";
import { detectPlatform, formatShortcut } from "@/app/shortcuts";
import { useEditor, useEditorStoreApi } from "@/app/store";
import { useUi, useUiStoreApi } from "@/app/ui";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

interface Entry {
  command: CommandDescriptor;
  enabled: boolean;
}

const itemClass = [
  "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm text-ink select-none",
  "data-[selected=true]:bg-muted data-[selected=true]:outline-2 data-[selected=true]:outline-focus-ring",
  "data-[disabled=true]:text-muted-foreground",
].join(" ");

const groupClass =
  "p-1 **:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:py-1.5 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-semibold **:[[cmdk-group-heading]]:text-muted-foreground";

/**
 * Predictable filtering: every typed word must appear in the item's label (case-insensitive);
 * labels that start with the first word rank first. Fuzzy matching would let "customer" match
 * "Focus previous table (Home: first table)".
 */
export function paletteFilter(_value: string, search: string, keywords?: string[]): number {
  const label = (keywords ?? []).join(" ").toLowerCase();
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1;
  if (!words.every((word) => label.includes(word))) return 0;
  return label.startsWith(words[0]!) ? 1 : 0.5;
}

export function CommandPalette() {
  const ui = useUiStoreApi();
  const editor = useEditorStoreApi();
  const open = useUi((s) => s.paletteOpen);
  const model = useEditor((s) => s.model);
  const pending = useRef<(() => void) | null>(null);
  const platform = detectPlatform();

  // Evaluate availability once per opening, while focus is still where the user was.
  const entries = useMemo<Entry[]>(
    () =>
      open
        ? commandRegistry
            .list()
            .filter((command) => command.id !== "palette.open")
            .map((command) => ({ command, enabled: command.isEnabled?.() !== false }))
        : [],
    [open],
  );
  const tables = useMemo(() => (open ? tablesInFocusOrder(model) : []), [open, model]);

  const choose = (action: () => void) => {
    pending.current = action;
    ui.getState().setPaletteOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => ui.getState().setPaletteOpen(next)}>
      <DialogContent
        showCloseButton={false}
        className="top-1/4 translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          ui.getState().dialogReturnFocus?.focus();
          const action = pending.current;
          pending.current = null;
          action?.();
        }}
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Type to filter commands and tables, use the arrow keys to choose, and press Enter.
        </DialogDescription>
        <CommandPrimitive
          label="Command palette"
          loop
          filter={paletteFilter}
          className="flex flex-col"
        >
          <CommandPrimitive.Input
            placeholder="Type a command or table name…"
            aria-label="Search commands and tables"
            className="h-11 border-b border-border bg-transparent px-3 text-sm text-ink outline-none placeholder:text-muted-foreground"
          />
          <CommandPrimitive.List
            aria-label="Commands and tables"
            className="max-h-80 overflow-y-auto"
          >
            <CommandPrimitive.Empty className="py-6 text-center text-sm text-muted-foreground">
              No matching command or table.
            </CommandPrimitive.Empty>
            <CommandPrimitive.Group heading="Commands" className={groupClass}>
              {entries.map(({ command, enabled }) => (
                <CommandPrimitive.Item
                  key={command.id}
                  value={command.id}
                  keywords={[command.title]}
                  disabled={!enabled}
                  onSelect={() => choose(() => commandRegistry.run(command.id))}
                  className={itemClass}
                >
                  <span className="flex-1">{command.title}</span>
                  {command.shortcuts[0] ? (
                    <kbd className="font-sans text-xs text-muted-foreground">
                      {formatShortcut(command.shortcuts[0], platform)}
                    </kbd>
                  ) : null}
                </CommandPrimitive.Item>
              ))}
            </CommandPrimitive.Group>
            {tables.length > 0 ? (
              <CommandPrimitive.Group heading="Go to table" className={groupClass}>
                {tables.map((table) => (
                  <CommandPrimitive.Item
                    key={table.id}
                    value={`table:${table.id}`}
                    keywords={[table.name || "(unnamed)", "table"]}
                    onSelect={() => choose(() => focusCanvasTable(editor, table.id))}
                    className={itemClass}
                  >
                    <span className="text-muted-foreground">Table</span>
                    <span className="flex-1">{table.name || "(unnamed)"}</span>
                  </CommandPrimitive.Item>
                ))}
              </CommandPrimitive.Group>
            ) : null}
          </CommandPrimitive.List>
        </CommandPrimitive>
      </DialogContent>
    </Dialog>
  );
}
