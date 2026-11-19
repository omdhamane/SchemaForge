/**
 * A collapsible section of the properties panel (feature 006, T050; FR-028, contracts/layout.md
 * §3): the heading is a disclosure button with `aria-expanded`; its state is kept per user. The
 * content stays in the page while closed (`hidden`), so commands can find and open it.
 */
import { ChevronRight } from "lucide-react";
import { useId, type ReactNode } from "react";
import { useStore } from "zustand";
import type { SectionId } from "@/app/dashboard/preferences";
import { sectionsStore } from "@/app/propertiesSections";

export function CollapsibleSection({
  id,
  headingId,
  title,
  count,
  children,
}: {
  id: SectionId;
  /** The heading's ID, for the sections inside that are labelled by it. */
  headingId: string;
  title: string;
  count?: number;
  children: ReactNode;
}) {
  const open = useStore(sectionsStore, (s) => !s.closed[id]);
  const contentId = useId();
  return (
    <div data-section-id={id} className="flex flex-col gap-2 border-t border-sf-divider pt-3">
      <h3 id={headingId} className="text-sm font-semibold text-ink">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => sectionsStore.getState().setOpen(id, !open)}
          className="flex min-h-6 w-full items-center gap-1.5 rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <ChevronRight
            aria-hidden="true"
            className={`size-4 text-muted-foreground motion-safe:transition-transform ${open ? "rotate-90" : ""}`}
          />
          {title}
          {count === undefined ? null : (
            <span className="ml-auto text-caption font-normal text-muted-foreground">{count}</span>
          )}
        </button>
      </h3>
      <div id={contentId} hidden={!open} className="flex flex-col gap-2">
        {children}
      </div>
    </div>
  );
}
