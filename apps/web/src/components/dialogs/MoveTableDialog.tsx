/**
 * Move a table without dragging (feature 006, T053; FR-041, WCAG 2.5.7, contracts/layout.md §9):
 * "Move <table>", four arrow buttons that move one grid step, X and Y fields, and Done. Each
 * move dispatches `table.move` (one undoable change). Opened by `table.moveDialog` ("Move…").
 */
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import type { ReactNode } from "react";
import { MOVE_STEP } from "@/app/canvasKeyboard";
import { useEditor, useEditorStoreApi } from "@/app/store";
import { focusCanvas, useUi, useUiStoreApi } from "@/app/ui";
import { IntegerField } from "@/components/properties/fields";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { moveTable } from "@/domain/commands/layoutCommands";
import { findTable } from "@/domain/model";

/**
 * One step of the Move dialog: the canvas grid (the same as Shift+Arrow). contracts/layout.md §9
 * says 24 px, but the model snaps positions to the 16 px grid, so a 24 px step would land between
 * grid lines (as-built note in tasks.md).
 */
export const MOVE_DIALOG_STEP = MOVE_STEP;

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

function StepButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`inline-flex size-10 items-center justify-center rounded-md border border-input bg-surface text-ink hover:bg-muted ${focusRing}`}
    >
      {children}
    </button>
  );
}

function MoveForm({ tableId }: { tableId: string }) {
  const editor = useEditorStoreApi();
  const position = useEditor((s) => s.model.layout.tables[tableId]) ?? { x: 0, y: 0 };
  const move = (x: number, y: number) => {
    const result = editor.getState().dispatch(moveTable(tableId, { x, y }));
    return result.ok ? null : result.reason;
  };
  const step = (dx: number, dy: number) =>
    move(position.x + dx * MOVE_DIALOG_STEP, position.y + dy * MOVE_DIALOG_STEP);
  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Move by one step" className="grid w-max grid-cols-3 gap-1">
        <span />
        <StepButton label="Move up" onClick={() => step(0, -1)}>
          <ArrowUp aria-hidden="true" className="size-4" />
        </StepButton>
        <span />
        <StepButton label="Move left" onClick={() => step(-1, 0)}>
          <ArrowLeft aria-hidden="true" className="size-4" />
        </StepButton>
        <span />
        <StepButton label="Move right" onClick={() => step(1, 0)}>
          <ArrowRight aria-hidden="true" className="size-4" />
        </StepButton>
        <span />
        <StepButton label="Move down" onClick={() => step(0, 1)}>
          <ArrowDown aria-hidden="true" className="size-4" />
        </StepButton>
        <span />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <IntegerField label="X" value={position.x} onCommit={(x) => move(x, position.y)} />
        <IntegerField label="Y" value={position.y} onCommit={(y) => move(position.x, y)} />
      </div>
    </div>
  );
}

export function MoveTableDialog() {
  const ui = useUiStoreApi();
  const tableId = useUi((s) => s.moveTableId);
  const table = useEditor((s) => (tableId ? findTable(s.model, tableId) : undefined));
  const close = () => ui.getState().setMoveTable(null);
  return (
    <Dialog
      open={tableId !== null && table !== undefined}
      onOpenChange={(open) => (open ? undefined : close())}
    >
      {table ? (
        <DialogContent
          className="sm:max-w-xs"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const back = ui.getState().dialogReturnFocus;
            if (back?.isConnected) back.focus();
            else focusCanvas();
          }}
        >
          <DialogHeader>
            <DialogTitle>Move {table.name || "(unnamed)"}</DialogTitle>
            <DialogDescription>
              Each step moves the table {MOVE_DIALOG_STEP} px. Every move can be undone.
            </DialogDescription>
          </DialogHeader>
          <MoveForm tableId={table.id} />
          <DialogFooter>
            <button
              type="button"
              onClick={close}
              className={`inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground ${focusRing}`}
            >
              Done
            </button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
