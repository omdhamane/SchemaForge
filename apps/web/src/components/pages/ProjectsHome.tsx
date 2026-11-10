/**
 * The signed-in home page until the dashboard arrives (feature 004 US2, T065): the navy header
 * with the account menu, and a way into the editor. Design tokens only.
 */
import { useEffect, useRef } from "react";
import type { SessionStore } from "@/app/session/sessionStore";
import { UserMenu } from "@/components/shell/UserMenu";

export function ProjectsHome({
  session,
  navigate,
}: {
  session: SessionStore;
  navigate: (path: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="flex h-12 shrink-0 items-center gap-4 bg-header px-4 text-header-foreground">
        <span className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <span aria-hidden="true" className="inline-block size-2.5 rounded-sm bg-header-accent" />
          SchemaForge
        </span>
        <div className="ml-auto">
          <UserMenu session={session} navigate={navigate} />
        </div>
      </header>
      <main className="mx-auto w-full max-w-4xl flex-1 p-6">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold focus:outline-none">
          Projects
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Server-saved projects will appear here. You can keep working with local files in the
          editor.
        </p>
        <a
          href="/editor"
          onClick={(event) => {
            event.preventDefault();
            navigate("/editor");
          }}
          className="mt-6 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Open the editor
        </a>
      </main>
    </div>
  );
}
