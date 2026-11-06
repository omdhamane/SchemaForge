/**
 * Editor regions and F6 / Shift+F6 cycling (T033, US-6 #4, ui-commands.md `region.next/prev`).
 *
 * Each region element carries `data-region="<name>"` and `tabindex="-1"` so it can receive focus.
 * Cycling focuses the region's preferred target (an element marked `data-region-focus`, e.g. the
 * canvas's roving tab stop) or else the region itself. Regions not on the page are skipped.
 */
export const REGION_ORDER = ["header", "modeling-tools", "canvas", "properties", "issues"] as const;
export type RegionName = (typeof REGION_ORDER)[number];

function regionElement(name: RegionName, root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-region="${name}"]`);
}

/** The region containing the focused element, if any. */
export function currentRegion(root: Document = document): RegionName | null {
  const active = root.activeElement;
  const region = active instanceof Element ? active.closest<HTMLElement>("[data-region]") : null;
  const name = region?.dataset.region;
  return REGION_ORDER.find((candidate) => candidate === name) ?? null;
}

/** Moves focus to the next (`1`) or previous (`-1`) region present on the page, wrapping around. */
export function cycleRegion(direction: 1 | -1, root: Document = document): RegionName | null {
  const present = REGION_ORDER.filter((name) => regionElement(name, root) !== null);
  if (present.length === 0) return null;

  const current = currentRegion(root);
  const index = current ? present.indexOf(current) : -1;
  const nextIndex =
    index === -1
      ? direction === 1
        ? 0
        : present.length - 1
      : (index + direction + present.length) % present.length;
  const next = present[nextIndex];
  if (!next) return null;

  const region = regionElement(next, root);
  const target = region?.querySelector<HTMLElement>("[data-region-focus]") ?? region;
  target?.focus();
  return next;
}
