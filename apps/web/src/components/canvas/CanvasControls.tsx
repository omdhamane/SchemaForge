/**
 * Canvas zoom and fit controls plus a minimap (T090, FR-060). Every control is a labelled button
 * for pointer users; the minimap is a non-interactive overview. The buttons are not Tab stops,
 * because the canvas is a single Tab stop (ui-commands.md, T095): keyboard users run the same
 * commands with their shortcuts (announced via aria-keyshortcuts) or the command palette.
 * Feature 009 (FR-009): the minimap is 40 % smaller than React Flow's 200 × 150 default; React Flow
 * reads its SVG size from `style.width` / `style.height`.
 */
import { Maximize, Minus, Plus, ScanSearch } from "lucide-react";
import type { ReactNode } from "react";
import { MiniMap, Panel } from "@xyflow/react";
import { getCanvasController } from "@/app/canvasController";
import { commandRegistry, type CommandId } from "@/app/commands";
import { ariaKeyShortcuts, detectPlatform } from "@/app/shortcuts";

function ControlButton({
  label,
  command,
  onClick,
  children,
}: {
  label: string;
  command: CommandId;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      aria-keyshortcuts={ariaKeyShortcuts(
        commandRegistry.get(command)?.shortcuts ?? [],
        detectPlatform(),
      )}
      title={label}
      onClick={onClick}
      className={[
        "inline-flex size-8 items-center justify-center rounded-md bg-surface text-ink",
        "hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

/** 60 % of React Flow's default 200 × 150 (feature 009, FR-009). */
export const MINIMAP_SIZE = { width: 120, height: 90 } as const;

export function CanvasControls() {
  const run = (action: (c: NonNullable<ReturnType<typeof getCanvasController>>) => void) => () => {
    const controller = getCanvasController();
    if (controller) action(controller);
  };
  return (
    <>
      <Panel
        position="bottom-left"
        className="flex flex-col gap-1 rounded-md border border-border bg-surface p-1 shadow-sm"
      >
        <ControlButton label="Zoom in" command="canvas.zoomIn" onClick={run((c) => c.zoomIn())}>
          <Plus aria-hidden="true" className="size-4" />
        </ControlButton>
        <ControlButton label="Zoom out" command="canvas.zoomOut" onClick={run((c) => c.zoomOut())}>
          <Minus aria-hidden="true" className="size-4" />
        </ControlButton>
        <ControlButton
          label="Reset zoom to 100%"
          command="canvas.zoomReset"
          onClick={run((c) => c.zoomReset())}
        >
          <ScanSearch aria-hidden="true" className="size-4" />
        </ControlButton>
        <ControlButton label="Fit view" command="canvas.fitView" onClick={run((c) => c.fitView())}>
          <Maximize aria-hidden="true" className="size-4" />
        </ControlButton>
      </Panel>
      <MiniMap
        position="bottom-right"
        pannable={false}
        zoomable={false}
        nodeClassName="sf-minimap-node"
        nodeBorderRadius={4}
        style={MINIMAP_SIZE}
        className="rounded-md border border-border"
      />
    </>
  );
}
