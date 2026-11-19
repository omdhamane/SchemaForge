/**
 * Search Nodes (feature 006, T049; FR-026): a listbox of the tables and columns whose names match
 * what is typed; Enter (or a click) focuses the choice on the canvas: the table, or the column's
 * row in its table. Opened by `nodes.search` (Mod+Shift+F) and the Modeling Tools button.
 */
import { Command as CommandPrimitive } from "cmdk";
import { useMemo, useRef } from "react";
import { focusCanvasTable } from "@/app/canvasKeyboard";
import { tablesInFocusOrder } from "@/app/canvasSelectors";
import { useEditor, useEditorStoreApi } from "@/app/store";
import { useUi, useUiStoreApi } from "@/app/ui";
import { paletteFilter } from "@/components/CommandPalette";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

const itemClass = [
  "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm text-ink select-none",
  "data-[selected=true]:bg-muted data-[selected=true]:outline-2 data-[selected=true]:outline-focus-ring",
].join(" ");

const groupClass =
  "p-1 **:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:py-1.5 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-semibold **:[[cmdk-group-heading]]:text-muted-foreground";

/** Focuses a column's row on the canvas, once its table has been brought into view. */
function focusColumnRow(columnId: string) {
  let attempts = 0;
  const run = () => {
    const row = document.querySelector<HTMLElement>(`[data-canvas-column-id="${columnId}"]`);
    if (row) row.focus();
    else if (attempts++ < 5) requestAnimationFrame(run);
  };
  requestAnimationFrame(run);
}

export function SearchNodesDialog() {
  const ui = useUiStoreApi();
  const editor = useEditorStoreApi();
  const open = useUi((s) => s.searchOpen);
  const model = useEditor((s) => s.model);
  const pending = useRef<(() => void) | null>(null);
  const tables = useMemo(() => (open ? tablesInFocusOrder(model) : []), [open, model]);

  const choose = (action: () => void) => {
    pending.current = action;
    ui.getState().setSearchOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => ui.getState().setSearchOpen(next)}>
      <DialogContent
        showCloseButton={false}
        className="top-1/4 translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const action = pending.current;
          pending.current = null;
          if (action) action();
          else ui.getState().dialogReturnFocus?.focus();
        }}
      >
        <DialogTitle className="sr-only">Search nodes</DialogTitle>
        <DialogDescription className="sr-only">
          Type a table or column name, use the arrow keys to choose, and press Enter to go there.
        </DialogDescription>
        <CommandPrimitive
          label="Search nodes"
          loop
          filter={paletteFilter}
          className="flex flex-col"
        >
          <CommandPrimitive.Input
            placeholder="Table or column name…"
            aria-label="Search tables and columns"
            className="h-11 border-b border-border bg-transparent px-3 text-sm text-ink outline-none placeholder:text-muted-foreground"
          />
          <CommandPrimitive.List
            aria-label="Matching tables and columns"
            className="max-h-80 overflow-y-auto"
          >
            <CommandPrimitive.Empty className="py-6 text-center text-sm text-muted-foreground">
              No matching table or column.
            </CommandPrimitive.Empty>
            <CommandPrimitive.Group heading="Tables" className={groupClass}>
              {tables.map((table) => (
                <CommandPrimitive.Item
                  key={table.id}
                  value={`table:${table.id}`}
                  keywords={[table.name || "(unnamed)"]}
                  onSelect={() => choose(() => focusCanvasTable(editor, table.id))}
                  className={itemClass}
                >
                  <span className="flex-1">{table.name || "(unnamed)"}</span>
                  <span className="text-xs text-muted-foreground">
                    {table.columns.length} column{table.columns.length === 1 ? "" : "s"}
                  </span>
                </CommandPrimitive.Item>
              ))}
            </CommandPrimitive.Group>
            <CommandPrimitive.Group heading="Columns" className={groupClass}>
              {tables.flatMap((table) =>
                table.columns.map((column) => (
                  <CommandPrimitive.Item
                    key={column.id}
                    value={`column:${column.id}`}
                    keywords={[`${table.name}.${column.name}`, column.name]}
                    onSelect={() =>
                      choose(() => {
                        focusCanvasTable(editor, table.id);
                        focusColumnRow(column.id);
                      })
                    }
                    className={itemClass}
                  >
                    <span className="flex-1">
                      <span className="text-muted-foreground">{table.name || "(unnamed)"}.</span>
                      {column.name || "(unnamed)"}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {column.dataType}
                    </span>
                  </CommandPrimitive.Item>
                )),
              )}
            </CommandPrimitive.Group>
          </CommandPrimitive.List>
        </CommandPrimitive>
      </DialogContent>
    </Dialog>
  );
}
