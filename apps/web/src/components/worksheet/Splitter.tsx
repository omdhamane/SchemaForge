/**
 * A pane splitter (WAI-ARIA window splitter): a focusable `separator` with its value in pixels.
 * Drag it, or focus it and use the arrow keys (Shift for bigger steps), Home and End. The panes
 * also have buttons that resize them in one click (WCAG 2.5.7), so dragging is never required.
 */
import { useRef, type PointerEvent } from "react";

export function Splitter({
  orientation,
  label,
  controls,
  value,
  min,
  max,
  onChange,
  invert = false,
}: {
  /** "vertical" sits between left and right panes; "horizontal" between top and bottom. */
  orientation: "vertical" | "horizontal";
  label: string;
  controls: string;
  value: number;
  min: number;
  max: number;
  onChange(value: number): void;
  /** True when moving towards the end (right or down) makes the controlled pane smaller. */
  invert?: boolean;
}) {
  const drag = useRef<{ start: number; value: number } | null>(null);
  const clamp = (next: number) => Math.round(Math.min(max, Math.max(min, next)));
  const coordinate = (event: PointerEvent) =>
    orientation === "vertical" ? event.clientX : event.clientY;
  const sign = invert ? -1 : 1;

  return (
    // A focusable separator is a widget (WAI-ARIA window splitter), so it takes focus and keys.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-controls={controls}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className={[
        "group relative shrink-0 touch-none bg-sf-divider",
        "focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus-ring",
        orientation === "vertical"
          ? "w-px cursor-col-resize before:absolute before:inset-y-0 before:-left-1 before:-right-1 before:content-['']"
          : "h-px cursor-row-resize before:absolute before:inset-x-0 before:-top-1 before:-bottom-1 before:content-['']",
        "hover:bg-sf-blue",
      ].join(" ")}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { start: coordinate(event), value };
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        onChange(clamp(drag.current.value + sign * (coordinate(event) - drag.current.start)));
      }}
      onPointerUp={(event) => {
        drag.current = null;
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={() => (drag.current = null)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 64 : 16;
        const back = orientation === "vertical" ? "ArrowLeft" : "ArrowUp";
        const forward = orientation === "vertical" ? "ArrowRight" : "ArrowDown";
        let next: number | null = null;
        if (event.key === back) next = value - sign * step;
        else if (event.key === forward) next = value + sign * step;
        else if (event.key === "Home") next = min;
        else if (event.key === "End") next = max;
        if (next === null) return;
        event.preventDefault();
        onChange(clamp(next));
      }}
    />
  );
}
