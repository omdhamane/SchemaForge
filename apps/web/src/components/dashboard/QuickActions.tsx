/**
 * The dashboard's quick actions (feature 006, T042; FR-035, clarification Q4, contracts/layout.md
 * §4): New project, Import file, Open local file, and "Continue <name>" when a recent project
 * exists. Cards with an icon tile; each is one button or link.
 */
import { DatabaseZap, FilePlus2, FolderOpen, History, Upload } from "lucide-react";
import type { ReactNode } from "react";
import type { Project } from "@/app/projects/projectsApi";
import { IconTile } from "@/components/common/IconTile";

const cardClass =
  "flex items-start gap-3 rounded-card border border-card-border bg-surface p-4 text-left shadow-card hover:border-sf-input-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

function Content({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <>
      <IconTile icon={icon} />
      <span className="min-w-0">
        <span className="block text-body-sm font-semibold break-words text-ink">{title}</span>
        <span className="block text-body-sm text-muted-foreground">{description}</span>
      </span>
    </>
  );
}

export function QuickActions({
  recent,
  onNew,
  onImport,
  onOpenLocal,
  onContinue,
  onImportSql,
}: {
  /** The most recent project, if any ("Continue <name>"). */
  recent: Project | null;
  onNew(): void;
  onImport(): void;
  onOpenLocal(): void;
  onContinue(project: Project): void;
  /** Feature 007: "Import SQL"; the card is hidden without it. */
  onImportSql?(): void;
}) {
  return (
    <section
      aria-label="Quick actions"
      className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
    >
      {recent ? (
        <a
          href={`/projects/${recent.id}`}
          onClick={(event) => {
            event.preventDefault();
            onContinue(recent);
          }}
          className={cardClass}
        >
          <Content
            icon={<History />}
            title={`Continue ${recent.name}`}
            description="Pick up where you left off."
          />
        </a>
      ) : null}
      <button type="button" onClick={onNew} className={cardClass}>
        <Content
          icon={<FilePlus2 />}
          title="New schema"
          description="Start an empty model saved on the server."
        />
      </button>
      <button type="button" onClick={onImport} className={cardClass}>
        <Content
          icon={<Upload />}
          title="Import file"
          description="Save a local file as a new schema."
        />
      </button>
      {onImportSql ? (
        <button type="button" onClick={onImportSql} className={cardClass}>
          <Content
            icon={<DatabaseZap />}
            title="Import SQL"
            description="Turn a PostgreSQL or SQL Server script into a schema."
          />
        </button>
      ) : null}
      <button type="button" onClick={onOpenLocal} className={cardClass}>
        <Content
          icon={<FolderOpen />}
          title="Open local file"
          description="Work on a file from this computer."
        />
      </button>
    </section>
  );
}
