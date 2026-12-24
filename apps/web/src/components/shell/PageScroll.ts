/**
 * Feature 015 (FR-001, ADR-0002 amendment): the document never scrolls (html and body are
 * `overflow: hidden`, which stands in for the overlay scroll lock), so each full page is a
 * viewport-high column whose `main` scrolls: wheel, touch and keyboard (Page Down, arrows, Space)
 * once focus is inside it. Static classes only, so the strict style CSP is untouched.
 */
export const PAGE_COLUMN = "flex h-screen flex-col bg-canvas text-ink";
export const PAGE_MAIN = "min-h-0 flex-1 overflow-y-auto overscroll-contain";
