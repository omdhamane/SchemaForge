/**
 * "Page not found" (contracts/editor-ui.md §1): any path outside the route table. Design tokens
 * only (Constitution VIII.3).
 */
import { useEffect, useRef } from "react";
import { appNavigation } from "@/app/navigation";
import { appSession } from "@/app/session/sessionStore";
import { AppHeader } from "@/components/shell/AppHeader";
import { PAGE_COLUMN, PAGE_MAIN } from "@/components/shell/PageScroll";

const navigateTo = (path: string) => appNavigation.getState().navigate(path);

export function NotFoundPage({
  title = "Page not found",
  message = "There is nothing at this address.",
  linkLabel = "Go to SchemaForge",
  onHome,
}: {
  title?: string;
  message?: string;
  linkLabel?: string;
  onHome: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className={PAGE_COLUMN}>
      <AppHeader variant="notFound" session={appSession} navigate={navigateTo} />
      <main className={PAGE_MAIN}>
        <div className="flex min-h-full items-center justify-center p-6">
          <div className="max-w-md rounded-lg border border-border bg-surface p-8 text-center">
            <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold focus:outline-none">
              {title}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">{message}</p>
            <a
              href="/"
              onClick={(event) => {
                event.preventDefault();
                onHome();
              }}
              className="mt-6 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {linkLabel}
            </a>
          </div>
        </div>
      </main>
    </div>
  );
}
