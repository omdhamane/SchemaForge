/**
 * Left Modeling Tools panel (T031, FR-001). Tool buttons run registered commands and stay
 * disabled until their story registers them (T054 table, T067 relationship, T091 auto-layout).
 */
import { Network, Table2, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import { commandRegistry, type CommandId } from "@/app/commands";
import { ariaKeyShortcuts, detectPlatform, formatShortcut } from "@/app/shortcuts";

const TOOLS: Array<{ command: CommandId; label: string; icon: ReactNode }> = [
  {
    command: "table.create",
    label: "Table",
    icon: <Table2 aria-hidden="true" className="size-4" />,
  },
  {
    command: "fk.create",
    label: "Relationship",
    icon: <Network aria-hidden="true" className="size-4" />,
  },
  {
    command: "layout.auto",
    label: "Auto-layout",
    icon: <Workflow aria-hidden="true" className="size-4" />,
  },
];

export function ModelingTools() {
  const platform = detectPlatform();
  return (
    <aside
      data-region="modeling-tools"
      tabIndex={-1}
      aria-labelledby="modeling-tools-heading"
      className="flex w-56 shrink-0 flex-col gap-3 border-r border-border bg-surface p-3 focus:outline-none"
    >
      <h2
        id="modeling-tools-heading"
        className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
      >
        Modeling Tools
      </h2>
      <ul className="flex flex-col gap-1">
        {TOOLS.map(({ command, label, icon }) => {
          const descriptor = commandRegistry.get(command);
          const shortcut = descriptor?.shortcuts[0];
          return (
            <li key={command}>
              <button
                type="button"
                disabled={descriptor === undefined}
                aria-keyshortcuts={ariaKeyShortcuts(descriptor?.shortcuts ?? [], platform)}
                title={shortcut ? `${label} (${formatShortcut(shortcut, platform)})` : undefined}
                onClick={() => commandRegistry.run(command)}
                className={[
                  "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm text-ink",
                  "hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                  "disabled:cursor-not-allowed disabled:text-muted-foreground",
                ].join(" ")}
              >
                {icon}
                {label}
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
