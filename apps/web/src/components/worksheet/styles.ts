/** Shared class names of the worksheet page (design tokens only). */
export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** A compact toolbar button (icon and optional text). */
export const toolButton = [
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-body-sm font-medium text-ink",
  "hover:bg-muted aria-pressed:bg-sf-surface-muted aria-pressed:text-ink",
  "disabled:cursor-not-allowed disabled:opacity-60",
  focusRing,
].join(" ");

export const secondaryButton = [
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-input bg-background px-3",
  "text-sm font-medium text-ink hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60",
  focusRing,
].join(" ");

export const primaryButton = [
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium",
  "text-primary-foreground hover:bg-header-hover disabled:cursor-not-allowed disabled:opacity-60",
  focusRing,
].join(" ");
