/**
 * The reference's icon tile (feature 006; contracts/layout.md §4 – §5): an icon on a soft blue
 * square. Always decorative; the text next to it carries the meaning (FR-009).
 */
import type { ReactNode } from "react";

export function IconTile({ icon, size = "md" }: { icon: ReactNode; size?: "md" | "lg" }) {
  return (
    <span
      data-slot="icon-tile"
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-card bg-sf-surface-muted text-ink ${
        size === "lg" ? "size-16 [&_svg]:size-7" : "size-10 [&_svg]:size-5"
      }`}
    >
      {icon}
    </span>
  );
}
