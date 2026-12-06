/**
 * The canvas tooltip element (feature 009, FR-006 – FR-008, contracts/ui.md). Rendered once by
 * the canvas; shows the details of the table, column or relationship in `canvasTooltipStore`.
 * Positioned below its trigger (above it when there is no room) and kept inside the viewport.
 * Esc closes it in the capture phase, so the key does nothing else (selection and focus stay).
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import {
  CANVAS_TOOLTIP_ID,
  canvasTooltipStore,
  tooltipContent,
  type CanvasTooltipStore,
} from "@/app/canvasTooltip";
import { useEditor } from "@/app/store";

const GAP = 8;
const MARGIN = 4;

export function CanvasTooltip({ store = canvasTooltipStore }: { store?: CanvasTooltipStore }) {
  const target = useStore(store, (s) => s.target);
  const model = useEditor((s) => s.model);
  const content = target ? tooltipContent(model, target.kind, target.id) : null;
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      store.getState().close();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [target, store]);

  // The trigger disappeared (deleted, or scrolled out of the rendered area).
  useEffect(() => {
    if (target && (!target.anchor.isConnected || !content)) store.getState().close();
  }, [target, content, store]);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!target || !element) {
      setPosition(null);
      return;
    }
    const anchor = target.anchor.getBoundingClientRect();
    const own = element.getBoundingClientRect();
    const width = window.innerWidth;
    const height = window.innerHeight;
    let top = anchor.bottom + GAP;
    if (top + own.height > height - MARGIN) top = anchor.top - GAP - own.height;
    const left = Math.min(
      Math.max(MARGIN, anchor.left),
      Math.max(MARGIN, width - own.width - MARGIN),
    );
    setPosition({ left, top: Math.max(MARGIN, top) });
  }, [target, content?.title, content?.lines.length]);

  if (!target || !content) return null;
  return (
    <div
      ref={ref}
      id={CANVAS_TOOLTIP_ID}
      role="tooltip"
      data-tooltip-kind={target.kind}
      onPointerEnter={() => store.getState().tooltipEnter()}
      onPointerLeave={() => store.getState().tooltipLeave()}
      // Position via CSSOM (allowed by the CSP, like React Flow's own styles).
      style={position ?? { left: 0, top: 0, visibility: "hidden" }}
      className="fixed z-50 max-w-xs rounded-md border border-border bg-surface px-3 py-2 text-xs text-ink shadow-card"
    >
      <p className="font-semibold">{content.title}</p>
      <ul className="mt-1 flex flex-col gap-0.5 text-muted-foreground">
        {content.lines.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
    </div>
  );
}
