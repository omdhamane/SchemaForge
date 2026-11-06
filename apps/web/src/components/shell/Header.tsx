/**
 * Navy application header (T031, FR-001): product name, Open/Save, validation status, help.
 * Open/Save/help run registered commands; they are disabled until their story registers them
 * (T077 file commands, T097 shortcuts dialog).
 */
import { CircleHelp, FolderOpen, Save } from "lucide-react";
import type { ReactNode } from "react";
import { commandRegistry, type CommandId } from "@/app/commands";
import { useEditor } from "@/app/store";
import { summarize } from "@/domain/validation/engine";

function HeaderButton({
  command,
  label,
  icon,
  iconOnly = false,
}: {
  command: CommandId;
  label: string;
  icon: ReactNode;
  iconOnly?: boolean;
}) {
  const available = commandRegistry.get(command) !== undefined;
  return (
    <button
      type="button"
      aria-label={iconOnly ? label : undefined}
      disabled={!available}
      onClick={() => commandRegistry.run(command)}
      className={[
        "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium",
        "text-header-foreground hover:bg-header-hover",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring-on-dark",
        "disabled:cursor-not-allowed disabled:opacity-60",
      ].join(" ")}
    >
      {icon}
      {iconOnly ? null : label}
    </button>
  );
}

export function Header() {
  const issues = useEditor((s) => s.issues);
  const summary = summarize(issues);

  return (
    <header
      data-region="header"
      tabIndex={-1}
      className="flex h-12 shrink-0 items-center gap-4 bg-header px-4 text-header-foreground focus:outline-none"
    >
      <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight">
        <span aria-hidden="true" className="inline-block size-2.5 rounded-sm bg-header-accent" />
        SchemaForge
      </h1>

      <nav aria-label="File" className="flex items-center gap-1">
        <HeaderButton
          command="model.open"
          label="Open"
          icon={<FolderOpen aria-hidden="true" className="size-4" />}
        />
        <HeaderButton
          command="model.save"
          label="Save"
          icon={<Save aria-hidden="true" className="size-4" />}
        />
      </nav>

      <div className="ml-auto flex items-center gap-3">
        {/* T082 turns this into the button that opens the issues list. */}
        <div role="status" aria-live="polite" className="text-sm">
          <span className="sr-only">Validation: </span>
          {summary.label}
        </div>
        <HeaderButton
          command="help.shortcuts"
          label="Keyboard shortcuts"
          iconOnly
          icon={<CircleHelp aria-hidden="true" className="size-4" />}
        />
      </div>
    </header>
  );
}
