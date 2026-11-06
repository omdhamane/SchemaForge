/**
 * View commands (T084, contracts/ui-commands.md): validation.openPanel (Ctrl/Cmd+Shift+M) opens
 * the issues panel and focuses the first issue (or the panel); validation.focusIssue (Enter on an
 * issue) activates the focused issue. US5 (T091) adds the canvas view commands here.
 */
import type { CommandRegistry } from "./commands";
import { createFocusIssue } from "./focusIssue";
import type { EditorStore } from "./store";
import type { UiStore } from "./ui";

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** Index of the issue whose list item has focus, if any. */
function focusedIssueIndex(): number | null {
  const item = document.activeElement?.closest<HTMLElement>("[data-issue-index]");
  const index = item?.dataset.issueIndex;
  return index === undefined ? null : Number(index);
}

export function registerViewCommands(
  registry: CommandRegistry,
  editor: EditorStore,
  ui: UiStore,
): () => void {
  const focusIssue = createFocusIssue(editor, ui);
  const offs = [
    registry.register({
      id: "validation.openPanel",
      title: "Show validation issues",
      shortcuts: ["Mod+Shift+M"],
      scope: "global",
      run: () => {
        ui.getState().setIssuesOpen(true);
        void (async () => {
          await nextFrame();
          await nextFrame();
          const target =
            document.querySelector<HTMLElement>("[data-issue-index]") ??
            document.querySelector<HTMLElement>('[data-region="issues"]');
          target?.focus();
        })();
      },
    }),
    registry.register({
      id: "validation.focusIssue",
      title: "Go to issue",
      shortcuts: ["Enter"],
      scope: "global",
      isEnabled: () => focusedIssueIndex() !== null,
      run: () => {
        const index = focusedIssueIndex();
        const issue = index === null ? undefined : editor.getState().issues[index];
        if (issue) void focusIssue(issue);
      },
    }),
  ];
  return () => offs.forEach((off) => off());
}
