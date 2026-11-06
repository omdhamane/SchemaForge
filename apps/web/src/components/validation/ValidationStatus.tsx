/**
 * Header validation badge (T082, FR-070). Shows "Valid" or "N errors, M warnings" and opens the
 * issues panel. A separate polite live region announces only the counts, debounced, so typing does
 * not flood screen readers (FR-091).
 */
import { CircleAlert, CircleCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { useEditor } from "@/app/store";
import { useUi } from "@/app/ui";
import { summarize } from "@/domain/validation/engine";

export const ISSUES_PANEL_ID = "issues-panel";
const ANNOUNCE_DELAY_MS = 500;

export function ValidationStatus() {
  const issues = useEditor((s) => s.issues);
  const open = useUi((s) => s.issuesOpen);
  const setOpen = useUi((s) => s.setIssuesOpen);
  const summary = summarize(issues);

  const [announced, setAnnounced] = useState(summary.label);
  useEffect(() => {
    const timer = setTimeout(() => setAnnounced(summary.label), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [summary.label]);

  return (
    <>
      <button
        type="button"
        // The visible text is part of the name (WCAG 2.5.3 Label in Name).
        aria-label={`Validation: ${summary.label}`}
        aria-expanded={open}
        aria-controls={ISSUES_PANEL_ID}
        onClick={() => setOpen(!open)}
        className={[
          "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium",
          "text-header-foreground hover:bg-header-hover",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring-on-dark",
        ].join(" ")}
      >
        {summary.valid ? (
          <CircleCheck aria-hidden="true" className="size-4" />
        ) : (
          <CircleAlert aria-hidden="true" className="size-4 text-header-accent" />
        )}
        {summary.label}
      </button>
      <span role="status" aria-live="polite" className="sr-only">
        {announced}
      </span>
    </>
  );
}
