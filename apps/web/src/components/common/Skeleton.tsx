/**
 * Loading placeholders shaped like the content (feature 006; FR-008, contracts/layout.md §6).
 * The blocks are hidden from assistive technology; one visually hidden status message says what
 * is loading. They pulse only when the user allows motion (`motion-safe:`).
 */

export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <span
      data-slot="skeleton"
      className={`block rounded-input bg-sf-surface-muted motion-safe:animate-pulse ${className}`}
    />
  );
}

/** A status message for assistive technology, with the visual placeholders next to it. */
export function LoadingStatus({ label }: { label: string }) {
  return (
    <p role="status" className="sr-only">
      {label}
    </p>
  );
}

/** Placeholder project cards (the dashboard grid while it loads). */
export function SkeletonCards({ count, label }: { count: number; label: string }) {
  return (
    <div>
      <LoadingStatus label={label} />
      <div
        aria-hidden="true"
        className="grid grid-cols-[repeat(auto-fill,minmax(17.5rem,1fr))] gap-4"
      >
        {Array.from({ length: count }, (_, index) => (
          <div key={index} className="rounded-card border border-card-border bg-surface p-6">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="mt-3 h-4 w-1/2" />
            <Skeleton className="mt-2 h-4 w-1/3" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A centred loading view for a whole page (session check, opening a project). */
export function PageLoading({ label }: { label: string }) {
  return (
    <div className="flex h-screen flex-col bg-canvas">
      <div aria-hidden="true" className="h-header shrink-0 bg-header" />
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
        <LoadingStatus label={label} />
        <div aria-hidden="true" className="w-full max-w-sm space-y-3">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
        </div>
      </div>
    </div>
  );
}
