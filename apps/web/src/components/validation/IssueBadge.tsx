/** Visible severity marker for a highlighted element (T083): icon plus text, never color alone. */
import { CircleX, TriangleAlert } from "lucide-react";
import type { Severity } from "@/domain/validation/engine";

export function IssueBadge({ severity }: { severity: Severity | null }) {
  if (!severity) return null;
  const error = severity === "error";
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-semibold ${error ? "text-error" : "text-warning"}`}
    >
      {error ? (
        <CircleX aria-hidden="true" className="size-3.5" />
      ) : (
        <TriangleAlert aria-hidden="true" className="size-3.5" />
      )}
      {error ? "Error" : "Warning"}
    </span>
  );
}
