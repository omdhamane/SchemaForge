/**
 * Where the editor is (feature 006, T025; FR-003, contracts/layout.md §2): "Projects / <project
 * name>" for a server project, the file name for a local model ("Projects / <file>" when signed
 * in). "Projects" leaves through `onProjects`, which asks about unsaved changes first.
 */
import { ChevronRight } from "lucide-react";
import { useStore } from "zustand";
import type { DocumentSourceStore } from "@/app/projects/documentSource";
import type { SessionStore } from "@/app/session/sessionStore";

export function Breadcrumb({
  source,
  session,
  fileName,
  onProjects,
}: {
  source: DocumentSourceStore;
  session: SessionStore;
  fileName: string;
  onProjects: () => void;
}) {
  const signedIn = useStore(session, (s) => s.status === "signedIn");
  const name = useStore(source, (s) => (s.source.kind === "server" ? s.source.name : fileName));
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-sm">
        {signedIn ? (
          <li className="flex shrink-0 items-center gap-1.5">
            <a
              href="/"
              onClick={(event) => {
                event.preventDefault();
                onProjects();
              }}
              className="inline-flex min-h-6 items-center rounded text-link hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              Projects
            </a>
            <ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
          </li>
        ) : null}
        <li className="min-w-0">
          <span aria-current="page" className="block truncate font-medium" title={name}>
            {name}
          </span>
        </li>
      </ol>
    </nav>
  );
}
