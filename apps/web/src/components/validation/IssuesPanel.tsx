/**
 * Issues panel (T082, FR-070, FR-071, FR-073). Lists every issue in engine order (errors first)
 * with a severity icon and a text label (never color alone), the message, and the target path.
 * Activating an issue (click, Enter, or Space) focuses its target. Validation never blocks editing.
 */
import { CircleX, TriangleAlert, X } from "lucide-react";
import { useMemo } from "react";
import { createFocusIssue } from "@/app/focusIssue";
import { useEditor, useEditorStoreApi } from "@/app/store";
import { useUi, useUiStoreApi } from "@/app/ui";
import type { Issue } from "@/domain/validation/engine";
import { issueTargetPath } from "@/domain/validation/targetPath";
import { ISSUES_PANEL_ID } from "./ValidationStatus";

export function IssuesPanel({ onActivate }: { onActivate?: (issue: Issue) => void }) {
  const issues = useEditor((s) => s.issues);
  const model = useEditor((s) => s.model);
  const open = useUi((s) => s.issuesOpen);
  const setOpen = useUi((s) => s.setIssuesOpen);
  const editor = useEditorStoreApi();
  const ui = useUiStoreApi();
  const activate = useMemo(
    () => onActivate ?? createFocusIssue(editor, ui),
    [onActivate, editor, ui],
  );

  if (!open) return null;

  return (
    <section
      id={ISSUES_PANEL_ID}
      data-region="issues"
      tabIndex={-1}
      aria-labelledby="issues-heading"
      className="flex max-h-56 shrink-0 flex-col border-t border-border bg-surface focus:outline-none"
    >
      <div className="flex items-center justify-between px-4 py-2">
        <h2
          id="issues-heading"
          className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
        >
          Issues
        </h2>
        <button
          type="button"
          aria-label="Close issues"
          onClick={() => setOpen(false)}
          className="inline-flex size-7 items-center justify-center rounded-md text-ink hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>
      {issues.length === 0 ? (
        <p className="px-4 pb-3 text-sm text-muted-foreground">No issues. The model is valid.</p>
      ) : (
        <ul aria-label="Validation issues" className="overflow-y-auto px-2 pb-2">
          {issues.map((issue, index) => (
            <li key={`${issue.code}-${issue.targetId}-${index}`}>
              <button
                type="button"
                data-issue-index={index}
                onClick={() => void activate(issue)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  // Handle Enter here (and keep it from the global shortcut dispatcher) so the
                  // issue is activated exactly once.
                  event.preventDefault();
                  event.stopPropagation();
                  void activate(issue);
                }}
                className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm text-ink hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring"
              >
                {issue.severity === "error" ? (
                  <CircleX aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-error" />
                ) : (
                  <TriangleAlert
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-warning"
                  />
                )}
                <span
                  className={`shrink-0 font-semibold ${issue.severity === "error" ? "text-error" : "text-warning"}`}
                >
                  {issue.severity === "error" ? "Error" : "Warning"}
                </span>
                <span className="min-w-0 flex-1">{issue.message}</span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {issueTargetPath(model, issue)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
