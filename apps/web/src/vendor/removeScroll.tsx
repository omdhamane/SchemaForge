/**
 * Stand-in for `react-remove-scroll` (T098b, ADR-0002). Radix Dialog, AlertDialog and DropdownMenu
 * wrap their content in `RemoveScroll`, which injects inline `<style>` elements (scroll-bar gap and
 * pointer-event classes) through `react-style-singleton`. The strict CSP (`style-src 'self'`)
 * blocks those elements and reports a violation every time an overlay opens.
 *
 * SchemaForge does not need the scroll lock: the app shell fills the viewport and the document
 * never scrolls (`html, body { overflow: hidden }` in index.css). Modal overlays still cover the
 * page, Radix still traps focus, hides the rest of the page from assistive technology, and blocks
 * outside pointer events (via an inline style property, which the CSP allows). This component keeps
 * the `RemoveScroll` API and only renders its child.
 *
 * Vite and Vitest resolve the `react-remove-scroll` import to this file (see vite.config.ts).
 */
import { forwardRef, type ElementType, type ReactNode, type Ref } from "react";

interface RemoveScrollProps {
  children?: ReactNode;
  /** Element or component to render; Radix passes a Slot so its child receives the props. */
  as?: ElementType;
  // Scroll-lock options accepted for API compatibility and ignored.
  enabled?: boolean;
  shards?: unknown;
  allowPinchZoom?: boolean;
  noIsolation?: boolean;
  inert?: boolean;
  removeScrollBar?: boolean;
  noRelative?: boolean;
  gapMode?: string;
  forwardProps?: boolean;
  lockRef?: unknown;
  sideCar?: unknown;
  [prop: string]: unknown;
}

const RemoveScrollImpl = forwardRef(function RemoveScroll(
  {
    children,
    as: Component = "div",
    enabled: _enabled,
    shards: _shards,
    allowPinchZoom: _allowPinchZoom,
    noIsolation: _noIsolation,
    inert: _inert,
    removeScrollBar: _removeScrollBar,
    noRelative: _noRelative,
    gapMode: _gapMode,
    forwardProps: _forwardProps,
    lockRef: _lockRef,
    sideCar: _sideCar,
    ...rest
  }: RemoveScrollProps,
  ref: Ref<unknown>,
) {
  return (
    <Component ref={ref} {...rest}>
      {children}
    </Component>
  );
});

/** Class names the real package exposes for fixed elements; nothing reads them in this app. */
export const RemoveScroll = Object.assign(RemoveScrollImpl, {
  classNames: { fullWidth: "width-before-scroll-bar", zeroRight: "right-scroll-bar-position" },
});

export default RemoveScroll;
