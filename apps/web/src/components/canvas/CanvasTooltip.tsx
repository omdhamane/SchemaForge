/**
 * The canvas tooltip (see app/canvasTooltip.ts). Rendered once by the canvas, in a portal so the
 * canvas's overflow never clips it. Escape closes it from anywhere; it reopens on the next hover or
 * focus.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStore } from "zustand";
import { TOOLTIP_ID, tooltipDetails, tooltipStore } from "@/app/canvasTooltip";
import { useEditor } from "@/app/store";

const GAP = 8;

export function CanvasTooltip() {
  const target = useStore(tooltipStore, (s) => s.target);
  const model = useEditor((s) => s.model);
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") tooltipStore.getState().hide();
    };
    // Capture: an inner handler that stops propagation must not keep the tooltip open.
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [target]);

  const details = target ? tooltipDetails(model, target.kind, target.id) : null;

  // Below the anchor, or above it when there is no room; kept inside the window.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!target || !element) {
      setPosition(null);
      return;
    }
    const { width, height } = element.getBoundingClientRect();
    const { anchor } = target;
    const below = anchor.bottom + GAP;
    const top =
      below + height <= window.innerHeight ? below : Math.max(GAP, anchor.top - GAP - height);
    const left = Math.min(Math.max(GAP, anchor.left), window.innerWidth - width - GAP);
    setPosition({ left, top });
  }, [target, details?.title, details?.lines.length]);

  if (!target || !details) return null;
  return createPortal(
    <div
      ref={ref}
      id={TOOLTIP_ID}
      role="tooltip"
      data-tooltip-kind={target.kind}
      onPointerEnter={() => tooltipStore.getState().keep()}
      onPointerLeave={() => tooltipStore.getState().hideSoon("pointer")}
      className="fixed z-50 max-w-xs rounded-md bg-foreground px-3 py-2 text-xs text-background shadow-card"
      style={
        position
          ? { left: position.left, top: position.top }
          : { left: 0, top: 0, visibility: "hidden" }
      }
    >
      <p className="font-semibold break-words">{details.title}</p>
      <ul className="mt-1 flex flex-col gap-0.5">
        {details.lines.map((line, i) => (
          <li key={i} className="break-words">
            {line}
          </li>
        ))}
      </ul>
    </div>,
    document.body,
  );
}
