/**
 * The import report (feature 007; FR-003, FR-036, contracts/import-ui.md §2): groups in the order
 * "Not imported", "Imported with problems" (feature 014), "Changed", "Skipped", each a list of "Line n: message", and "Copy report".
 */
import { useState } from "react";
import type { ReportItem, ReportSeverity } from "@/app/sqlImport/requestImport";

const GROUPS: Array<{ severity: ReportSeverity; title: string }> = [
  { severity: "error", title: "Not imported" },
  // Feature 014: rows that were imported but fail a data check (fix them in the data editor).
  { severity: "flagged", title: "Imported with problems" },
  { severity: "changed", title: "Changed" },
  { severity: "skipped", title: "Skipped" },
];

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** The report as plain text, one item per line (for "Copy report"). */
export function reportText(report: readonly ReportItem[]): string {
  return report
    .map((i) => `Line ${i.line}${i.column ? `:${i.column}` : ""} [${i.code}] ${i.message}`)
    .join("\n");
}

export function ImportReport({
  report,
  headingLevel = 3,
}: {
  report: readonly ReportItem[];
  headingLevel?: 3 | 4;
}) {
  const [copied, setCopied] = useState(false);
  const Heading = headingLevel === 3 ? "h3" : "h4";
  if (report.length === 0) {
    return (
      <p className="text-body-sm text-muted-foreground">Everything in the script was imported.</p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {GROUPS.map(({ severity, title }) => {
        const items = report.filter((i) => i.severity === severity);
        if (items.length === 0) return null;
        return (
          <section key={severity} aria-labelledby={`import-report-${severity}`}>
            <Heading
              id={`import-report-${severity}`}
              className={`text-body-sm font-semibold ${severity === "error" || severity === "flagged" ? "text-error" : "text-ink"}`}
            >
              {title} ({items.length})
            </Heading>
            <ul className="mt-1 flex flex-col gap-1 text-body-sm">
              {items.map((item, index) => (
                <li key={`${item.line}-${item.column ?? 0}-${index}`}>
                  <span className="font-medium">Line {item.line}:</span> {item.message}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <div>
        <button
          type="button"
          onClick={() =>
            void navigator.clipboard?.writeText(reportText(report)).then(() => setCopied(true))
          }
          className={`inline-flex h-8 items-center rounded-md border border-input px-3 text-sm text-ink hover:bg-muted ${focusRing}`}
        >
          Copy report
        </button>
        <span role="status" className="ml-2 text-body-sm text-muted-foreground">
          {copied ? "Copied." : ""}
        </span>
      </div>
    </div>
  );
}
