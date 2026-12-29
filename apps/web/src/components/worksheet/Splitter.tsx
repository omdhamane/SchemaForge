/**
 * A pane divider for the worksheet (feature 019; FR-003): a focusable `separator` with its value,
 * moved by pointer drag or the arrow keys (Home / End jump to the limits). The size is a percentage
 * the page applies through React's `style` prop (CSSOM, which `style-src 'self'` doesn't govern).
 */
import { useRef, type KeyboardEvent, type PointerEvent } from "react";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring";

export function Splitter({
  label,
  orientation,
  value,
  min,
  max,
  onChange,
  container,
  controls,
}: {
  label: string;
  /** "vertical": a vertical bar that resizes widths; "horizontal": a bar that resizes heights. */
  orientation: "vertical" | "horizontal";
  value: number;
  min: number;
  max: number;
  onChange(value: number): void;
  /** The element the percentage is measured against. */
  container: () => HTMLElement | null;
  /** The pane it resizes. */
  controls: string;
}) {
  const dragging = useRef(false);
  const clamp = (v: number) => Math.round(Math.min(max, Math.max(min, v)));

  const fromPointer = (event: PointerEvent) => {
    const box = container()?.getBoundingClientRect();
    if (!box) return;
    const ratio =
      orientation === "vertical"
        ? (event.clientX - box.left) / box.width
        : (event.clientY - box.top) / box.height;
    onChange(clamp(ratio * 100));
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 10 : 2;
    const back = orientation === "vertical" ? "ArrowLeft" : "ArrowUp";
    const forward = orientation === "vertical" ? "ArrowRight" : "ArrowDown";
    let next: number | null = null;
    if (event.key === back) next = value - step;
    else if (event.key === forward) next = value + step;
    else if (event.key === "Home") next = min;
    else if (event.key === "End") next = max;
    if (next === null) return;
    event.preventDefault();
    onChange(clamp(next));
  };

  return (
    // A focusable separator is a widget (WAI-ARIA window splitter), which jsx-a11y doesn't know.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      role="separator"
      aria-label={label}
      aria-orientation={orientation}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-controls={controls}
      // A separator with a value is a focusable widget (WAI-ARIA window splitter pattern).
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        dragging.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (dragging.current) fromPointer(event);
      }}
      onPointerUp={(event) => {
        dragging.current = false;
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      className={`group relative shrink-0 touch-none bg-sf-divider hover:bg-primary ${
        orientation === "vertical" ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize"
      } ${focusRing}`}
    />
  );
}
