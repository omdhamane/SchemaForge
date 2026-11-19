/**
 * A visible empty state (feature 006; FR-007, contracts/layout.md §5): an icon tile, a heading, one
 * sentence and up to two actions. Replaces the plain-text "Nothing here" lines.
 */
import type { ReactNode } from "react";
import { IconTile } from "./IconTile";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export interface EmptyStateAction {
  label: string;
  onClick(): void;
}

export function EmptyState({
  icon,
  heading,
  headingLevel = 3,
  actions = [],
  children,
  className = "",
}: {
  icon?: ReactNode;
  heading: string;
  headingLevel?: 2 | 3;
  actions?: EmptyStateAction[];
  children?: ReactNode;
  className?: string;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const shown = actions.slice(0, 2);
  return (
    <div
      data-slot="empty-state"
      className={`flex flex-col items-center gap-3 rounded-card border border-card-border bg-surface px-6 py-10 text-center ${className}`}
    >
      {icon ? <IconTile icon={icon} size="lg" /> : null}
      <Heading className="text-title font-semibold text-ink">{heading}</Heading>
      {children ? <p className="max-w-md text-body-sm text-muted-foreground">{children}</p> : null}
      {shown.length > 0 ? (
        <div className="mt-1 flex flex-wrap justify-center gap-2">
          {shown.map((action, index) => (
            <button
              key={action.label}
              type="button"
              onClick={action.onClick}
              className={`inline-flex h-9 items-center rounded-input px-4 text-body-sm font-medium ${
                index === 0
                  ? "bg-primary text-primary-foreground hover:bg-header-hover"
                  : "border border-input bg-surface text-ink hover:bg-muted"
              } ${focusRing}`}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
