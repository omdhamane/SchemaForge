/**
 * View commands (T084, contracts/ui-commands.md): validation.openPanel (Ctrl/Cmd+Shift+M) opens
 * the issues panel and focuses the first issue (or the panel); validation.focusIssue (Enter on an
 * issue) activates the focused issue.
 *
 * Canvas commands (T091): layout.auto (Shift+L), canvas.zoomIn/Out/Reset (+ or =, -, 0),
 * canvas.fitView (Shift+1), canvas.pan (Ctrl/Cmd+Arrow). Character shortcuts work only while the
 * canvas has focus (shortcuts.ts); buttons in Modeling Tools and the canvas controls run the same
 * commands from anywhere.
 */
import type { CommandRegistry } from "./commands";
import { getCanvasController } from "./canvasController";
import { createFocusIssue } from "./focusIssue";
import type { EditorStore } from "./store";
import type { UiStore } from "./ui";

/** Screen pixels per keyboard pan step. */
const PAN_STEP = 96;
const PAN: Record<string, [number, number]> = {
  "Mod+ArrowLeft": [PAN_STEP, 0],
  "Mod+ArrowRight": [-PAN_STEP, 0],
  "Mod+ArrowUp": [0, PAN_STEP],
  "Mod+ArrowDown": [0, -PAN_STEP],
};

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
  const hasCanvas = () => getCanvasController() !== null;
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
    registry.register({
      id: "layout.auto",
      title: "Auto-layout",
      shortcuts: ["Shift+L"],
      scope: "global",
      isEnabled: hasCanvas,
      run: () => {
        getCanvasController()
          ?.autoLayout()
          .catch(() =>
            ui.getState().openAlert({
              title: "Auto-layout failed",
              message: "Auto-layout could not finish. Your diagram was not changed.",
            }),
          );
      },
    }),
    registry.register({
      id: "canvas.zoomIn",
      title: "Zoom in",
      shortcuts: ["+", "="],
      scope: "canvas",
      isEnabled: hasCanvas,
      run: () => getCanvasController()?.zoomIn(),
    }),
    registry.register({
      id: "canvas.zoomOut",
      title: "Zoom out",
      shortcuts: ["-"],
      scope: "canvas",
      isEnabled: hasCanvas,
      run: () => getCanvasController()?.zoomOut(),
    }),
    registry.register({
      id: "canvas.zoomReset",
      title: "Reset zoom to 100%",
      shortcuts: ["0"],
      scope: "canvas",
      isEnabled: hasCanvas,
      run: () => getCanvasController()?.zoomReset(),
    }),
    registry.register({
      id: "canvas.fitView",
      title: "Fit view",
      shortcuts: ["Shift+1"],
      scope: "canvas",
      isEnabled: hasCanvas,
      run: () => getCanvasController()?.fitView(),
    }),
    registry.register({
      id: "canvas.pan",
      title: "Pan the view",
      shortcuts: Object.keys(PAN),
      scope: "canvas",
      isEnabled: hasCanvas,
      run: (context) => {
        const [dx, dy] = PAN[context?.shortcut ?? ""] ?? [0, 0];
        getCanvasController()?.panBy(dx, dy);
      },
    }),
  ];
  return () => offs.forEach((off) => off());
}
