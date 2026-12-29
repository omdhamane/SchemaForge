/**
 * A project on the dashboard (feature 006, T041; FR-030, FR-031, contracts/layout.md §4): the name
 * (a link whose area covers the card), "Edited <relative time>" with the exact time in `title` and
 * `dateTime`, the revision, and the "Actions for <name>" menu. White card, `card` radius and
 * border, 24 px padding, focus ring on the link.
 */
import { MoreHorizontal } from "lucide-react";
import type { Project } from "@/app/projects/projectsApi";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export function relativeTime(iso: string, now: number): string {
  const seconds = Math.round((now - Date.parse(iso)) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  return new Date(iso).toLocaleDateString();
}

export interface ProjectCardActions {
  open(project: Project): void;
  rename(project: Project): void;
  duplicate(project: Project): void;
  archive(project: Project): void;
  restore(project: Project): void;
  /** Feature 019: opens the project's full-page SQL Worksheet. */
  worksheet?(project: Project): void;
}

export function ProjectCard({
  project,
  now,
  archived,
  actions,
}: {
  project: Project;
  now: number;
  /** Shown in the Archived view: Restore instead of Rename and Archive. */
  archived: boolean;
  actions: ProjectCardActions;
}) {
  return (
    <li className="relative flex flex-col gap-2 rounded-card border border-card-border bg-surface p-6 shadow-card hover:border-sf-input-border">
      <div className="flex items-start gap-2">
        <a
          href={`/projects/${project.id}`}
          onClick={(event) => {
            event.preventDefault();
            actions.open(project);
          }}
          // The link's area covers the whole card (the menu button sits above it).
          className={`min-w-0 flex-1 truncate rounded text-title font-semibold text-ink after:absolute after:inset-0 after:rounded-card hover:underline ${focusRing}`}
        >
          {project.name}
        </a>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            aria-label={`Actions for ${project.name}`}
            className={`relative z-10 inline-flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-muted ${focusRing}`}
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            <DropdownMenuItem onSelect={() => actions.open(project)}>Open</DropdownMenuItem>
            {!archived && actions.worksheet ? (
              <DropdownMenuItem onSelect={() => actions.worksheet?.(project)}>
                Open SQL Worksheet
              </DropdownMenuItem>
            ) : null}
            {archived ? (
              <DropdownMenuItem onSelect={() => actions.restore(project)}>
                Restore to list
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => actions.rename(project)}>Rename</DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => actions.duplicate(project)}>
              Duplicate
            </DropdownMenuItem>
            {archived ? null : (
              <DropdownMenuItem onSelect={() => actions.archive(project)}>Archive</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <p className="text-body-sm text-muted-foreground">
        Edited{" "}
        <time dateTime={project.updatedAt} title={new Date(project.updatedAt).toLocaleString()}>
          {relativeTime(project.updatedAt, now)}
        </time>
      </p>
      <p className="text-caption text-muted-foreground">Revision {project.latestRevision}</p>
    </li>
  );
}
