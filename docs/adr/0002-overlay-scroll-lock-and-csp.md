# ADR-0002: No overlay scroll lock, to keep the strict style CSP

- **Status**: Accepted
- **Date**: 2026-11-06
- **Feature**: `specs/001-visual-schema-editor` (T098b, FR-091)
- **Deciders**: Project owner (Om Dhamane)
- **Approved**: 2026-11-06 by Om Dhamane (project owner), after architecture review
- **Constitution**: I.4 (deviations recorded as ADR), IV.8 (strict CSP)

## Context

The production build ships `style-src 'self'` without `'unsafe-inline'`. Every Radix overlay the
app uses (Dialog, AlertDialog, DropdownMenu) wraps its content in `react-remove-scroll`, which
injects inline `<style>` elements through `react-style-singleton`: one with the scroll-bar gap
(measured per browser) and one with per-instance `pointer-events` class names. The CSP blocks both,
so each overlay opened caused two `style-src-elem` violations in Chromium and Firefox.

Options considered, in order of preference (tasks.md T098b):

1. Avoid the injected styles: drop the scroll lock and provide what it achieves in static CSS.
2. Allow the styles by `sha256-` hash. Rejected: the text contains per-instance IDs and the
   measured scroll-bar width, so it is not constant.
3. A nonce or `'unsafe-inline'`. Rejected: a static site cannot issue per-request nonces, and a
   fixed nonce is equivalent to `'unsafe-inline'`.

Radix has no prop to turn off `RemoveScroll` for modal dialogs; `modal={false}` would also remove
focus trapping and `aria-hidden` on the rest of the page, which accessibility requires.

## Decision

Vite and Vitest resolve `react-remove-scroll` to `apps/web/src/vendor/removeScroll.tsx`, which
keeps the component API and renders only its child. `index.css` sets
`html, body { height: 100%; overflow: hidden }`; the app shell already fills the viewport and the
document never scrolls, so there is nothing to lock.

Unchanged: modal overlays still cover the page, Radix still traps focus, hides the background from
assistive technology, and blocks outside pointer events (an inline style _property_, which
`style-src` allows). The CSP itself does not change.

## Consequences

- `tests/e2e/csp.spec.ts` opens every dialog and overlay in both browsers and fails on any
  `securitypolicyviolation`; it guards this decision.
- If a future screen needs document scrolling or a Radix component that relies on the scroll lock
  (Select, Popover), revisit this ADR: the stand-in applies to every import of the package.
- Upgrading Radix requires checking that the `RemoveScroll` props it passes are still accepted.
