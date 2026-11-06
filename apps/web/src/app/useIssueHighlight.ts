/**
 * The severity to highlight an element with, if the user reached it by activating a validation
 * issue (T083). The highlight lasts only while the selection is still that issue's target, so it
 * disappears as soon as the user selects something else.
 */
import { useEditor } from "./store";
import { useUi } from "./ui";
import type { Severity } from "@/domain/validation/engine";

export function useIssueHighlight(targetId: string): Severity | null {
  const highlight = useUi((s) => s.issueHighlight);
  const selection = useEditor((s) => s.selection);
  if (!highlight || highlight.targetId !== targetId) return null;
  return selection?.kind === highlight.targetKind && selection.id === highlight.targetId
    ? highlight.severity
    : null;
}

/** Same rule for a whole table on the canvas: highlighted while the selection is in it. */
export function useTableIssueHighlight(tableId: string): Severity | null {
  const highlight = useUi((s) => s.issueHighlight);
  const selection = useEditor((s) => s.selection);
  if (!highlight || highlight.tableId !== tableId) return null;
  return selection?.kind === highlight.targetKind && selection.id === highlight.targetId
    ? highlight.severity
    : null;
}

/** Outline classes for a highlighted element (token colors, never color alone: icon + text too). */
export function highlightClass(severity: Severity | null): string {
  if (severity === "error") return "outline-2 outline-offset-1 outline-error";
  if (severity === "warning") return "outline-2 outline-offset-1 outline-warning";
  return "";
}

/** Lookup form for lists (hooks cannot be called per item): `severityFor(targetId)`. */
export function useIssueHighlightLookup(): (targetId: string) => Severity | null {
  const highlight = useUi((s) => s.issueHighlight);
  const selection = useEditor((s) => s.selection);
  return (targetId) =>
    highlight &&
    highlight.targetId === targetId &&
    selection?.kind === highlight.targetKind &&
    selection.id === highlight.targetId
      ? highlight.severity
      : null;
}
