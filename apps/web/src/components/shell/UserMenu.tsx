/**
 * The header's account control (feature 004, T047; FR-006, contracts/editor-ui.md §2). Signed in:
 * a menu button labelled with the user's email, with "Projects" and "Sign out". Signed out:
 * "Sign in" and "Sign up" links. While the session is still being checked, nothing is shown.
 */
import { ChevronDown, CircleUser } from "lucide-react";
import { useStore } from "zustand";
import type { SessionStore } from "@/app/session/sessionStore";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const linkClass = [
  "inline-flex h-8 items-center rounded-md px-2.5 text-sm font-medium",
  "text-header-foreground hover:bg-header-hover",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring-on-dark",
].join(" ");

export function UserMenu({
  session,
  navigate,
}: {
  session: SessionStore;
  navigate: (path: string) => void;
}) {
  const status = useStore(session, (state) => state.status);
  const email = useStore(session, (state) => state.user?.email ?? "");

  if (status === "unknown") return null;

  if (status === "signedOut") {
    const link = (path: string, label: string) => (
      <a
        href={path}
        className={linkClass}
        onClick={(event) => {
          event.preventDefault();
          navigate(path);
        }}
      >
        {label}
      </a>
    );
    return (
      <nav aria-label="Account" className="flex items-center gap-1">
        {link("/sign-in", "Sign in")}
        {link("/sign-up", "Sign up")}
      </nav>
    );
  }

  return (
    // Non-modal, like the File menu (axe aria-hidden-focus).
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger aria-label={`Account: ${email}`} className={`${linkClass} gap-1.5`}>
        {/* Small screens: an icon; the account's name stays in the button's label. */}
        <CircleUser aria-hidden="true" className="size-4 sm:hidden" />
        <span className="hidden max-w-48 truncate sm:inline">{email}</span>
        <ChevronDown aria-hidden="true" className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuItem onSelect={() => navigate("/")}>Schemas</DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            void session
              .getState()
              .signOut()
              .then(() => navigate("/"));
          }}
        >
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
