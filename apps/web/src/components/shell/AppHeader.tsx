/**
 * The one header on every route (feature 006, T024; FR-001, FR-004, FR-005, contracts/layout.md
 * §1): 64 px navy bar with the EVERSANA logo and "SchemaForge", the main navigation ("Projects",
 * signed in), and on the right Help first (WCAG 3.2.6 Consistent Help), then the account menu or
 * Sign in / Sign up. The editor passes its editor bar as `children`, so both bars form one
 * `banner` landmark.
 */
import { CircleHelp } from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";
import { useStore } from "zustand";
import { commandRegistry } from "@/app/commands";
import type { SessionStore } from "@/app/session/sessionStore";
import { ariaKeyShortcuts, detectPlatform, formatShortcut } from "@/app/shortcuts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EversanaLogo } from "./EversanaLogo";
import { UserMenu } from "./UserMenu";

export type HeaderVariant = "editor" | "dashboard" | "manage" | "auth" | "notFound" | "worksheet";

export const onDarkButtonClass = [
  "inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium",
  "text-header-foreground hover:bg-header-hover",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring-on-dark",
  "disabled:cursor-not-allowed disabled:opacity-60",
].join(" ");

/** A plain left click (no modifier): the client router handles it; others open as usual. */
function isPlainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/**
 * The EVERSANA logo and "SchemaForge": a link to the home page (`/`) on every page; signed in that is the
 * Schemas dashboard, signed out the local editor. In the editor it is also the page's h1.
 */
function Brand({
  variant,
  onClick,
}: {
  variant: HeaderVariant;
  onClick: (event: MouseEvent) => void;
}) {
  const link = (
    <a
      href="/"
      aria-label="SchemaForge home"
      onClick={onClick}
      className="flex items-center gap-3 rounded-md text-title font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring-on-dark"
    >
      <EversanaLogo markOnly className="h-7 w-auto shrink-0 sm:hidden" />
      <EversanaLogo className="hidden h-7 w-auto shrink-0 sm:block" />
      <span
        aria-hidden="true"
        className="hidden h-6 w-px bg-header-foreground/40 sm:inline-block"
      />
      <span className="hidden sm:inline">SchemaForge</span>
    </a>
  );
  // The editor has no other page heading; elsewhere the page's own h1 names it.
  return variant === "editor" ? <h1 className="flex">{link}</h1> : link;
}

/** Help outside the editor: what SchemaForge is, signing in, and where the shortcuts are. */
function HelpButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={onDarkButtonClass} onClick={() => setOpen(true)}>
        <CircleHelp aria-hidden="true" className="size-4" />
        <span className="sr-only sm:not-sr-only">Help</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Help</DialogTitle>
            <DialogDescription>Designing database schemas with SchemaForge.</DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-2 pl-5 text-body-sm">
            <li>
              Signing in keeps your schemas on the server, with their revision history and sandbox
              runs. You can also work on a local file without an account.
            </li>
            <li>
              Forgot your password or locked out? Wait for the time shown on the sign-in page, then
              try again.
            </li>
            <li>
              In the editor, Keyboard shortcuts (or ? on the canvas) lists every shortcut, and
              Ctrl+K (⌘K on macOS) opens the command palette.
            </li>
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** "Keyboard shortcuts" in the editor (the registered `help.shortcuts` command). */
function ShortcutsButton() {
  const platform = detectPlatform();
  const descriptor = commandRegistry.get("help.shortcuts");
  const shortcut = descriptor?.shortcuts[0];
  return (
    <button
      type="button"
      aria-label="Keyboard shortcuts"
      aria-keyshortcuts={ariaKeyShortcuts(descriptor?.shortcuts ?? [], platform)}
      title={
        shortcut
          ? `Keyboard shortcuts (${formatShortcut(shortcut, platform)})`
          : "Keyboard shortcuts"
      }
      disabled={descriptor === undefined}
      onClick={() => commandRegistry.run("help.shortcuts")}
      className={onDarkButtonClass}
    >
      <CircleHelp aria-hidden="true" className="size-4" />
    </button>
  );
}

export function AppHeader({
  variant,
  session,
  navigate,
  onProjects,
  onManage,
  children,
}: {
  variant: HeaderVariant;
  session: SessionStore;
  navigate: (path: string) => void;
  /** "Projects" from the editor: asks about unsaved changes first (nav.projects). */
  onProjects?: () => void;
  /** Feature 015: "Manage schemas" from the editor (asks about unsaved changes first). */
  onManage?: () => void;
  children?: ReactNode;
}) {
  const signedIn = useStore(session, (s) => s.status === "signedIn");
  const go = (path: string) => (event: MouseEvent) => {
    event.preventDefault();
    navigate(path);
  };
  return (
    <header
      data-region="header"
      tabIndex={-1}
      className="flex shrink-0 flex-col bg-header text-header-foreground focus:outline-none"
    >
      <div className="flex h-header min-w-0 items-center gap-3 px-3 sm:gap-6 sm:px-6">
        <Brand
          variant={variant}
          onClick={(event) => {
            if (!isPlainClick(event)) return;
            event.preventDefault();
            // Signed in, leaving the editor goes through onProjects (asks about unsaved changes);
            // signed out, `/` is the same local editor, so nothing is lost.
            if (signedIn && onProjects) onProjects();
            else navigate("/");
          }}
        />
        {signedIn ? (
          <nav aria-label="Main" className="flex min-w-0 gap-1">
            <a
              href="/"
              aria-current={variant === "dashboard" ? "page" : undefined}
              onClick={
                onProjects
                  ? (event) => {
                      event.preventDefault();
                      onProjects();
                    }
                  : go("/")
              }
              className={`${onDarkButtonClass} aria-[current=page]:bg-header-hover`}
            >
              Schemas
            </a>
            <a
              href="/schemas"
              aria-current={variant === "manage" ? "page" : undefined}
              onClick={
                onManage
                  ? (event) => {
                      event.preventDefault();
                      onManage();
                    }
                  : go("/schemas")
              }
              className={`${onDarkButtonClass} aria-[current=page]:bg-header-hover`}
            >
              <span className="hidden md:inline">Manage schemas</span>
              <span className="md:hidden">Manage</span>
            </a>
          </nav>
        ) : null}
        <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
          {variant === "editor" ? <ShortcutsButton /> : <HelpButton />}
          <UserMenu session={session} navigate={navigate} />
        </div>
      </div>
      {children}
    </header>
  );
}
