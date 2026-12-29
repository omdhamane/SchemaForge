/**
 * Worksheet tabs (feature 019; FR-005): a tablist with one tab per worksheet, a rename field
 * (double-click or F2), a close control per tab (Delete on the focused tab) and "New worksheet". Arrow keys move between tabs
 * (automatic activation); Delete closes the focused tab.
 */
import { Plus, X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import type { WorksheetTab } from "@/app/worksheet/worksheetStore";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring";

export const tabId = (id: string) => `ws-tab-${id}`;
export const EDITOR_PANEL_ID = "ws-editor-panel";

export function WorksheetTabs({
  tabs,
  activeId,
  runningId,
  onSelect,
  onNew,
  onRename,
  onClose,
}: {
  tabs: WorksheetTab[];
  activeId: string;
  runningId: string | null;
  onSelect(id: string): void;
  onNew(): void;
  onRename(id: string, title: string): void;
  onClose(id: string): void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const focusTab = (id: string) =>
    queueMicrotask(() => document.getElementById(tabId(id))?.focus());

  const startRename = (tab: WorksheetTab) => {
    setDraft(tab.title);
    setEditing(tab.id);
  };

  const finishRename = (id: string, save: boolean) => {
    if (save) onRename(id, draft);
    setEditing(null);
    focusTab(id);
  };

  const onKeyDown = (event: KeyboardEvent, tab: WorksheetTab) => {
    const index = tabs.findIndex((t) => t.id === tab.id);
    let target: WorksheetTab | undefined;
    if (event.key === "ArrowRight") target = tabs[(index + 1) % tabs.length];
    else if (event.key === "ArrowLeft") target = tabs[(index - 1 + tabs.length) % tabs.length];
    else if (event.key === "Home") target = tabs[0];
    else if (event.key === "End") target = tabs.at(-1);
    else if (event.key === "F2") {
      event.preventDefault();
      startRename(tab);
      return;
    } else if (event.key === "Delete" && tab.id !== runningId) {
      event.preventDefault();
      onClose(tab.id);
      return;
    }
    if (!target) return;
    event.preventDefault();
    onSelect(target.id);
    focusTab(target.id);
  };

  return (
    <div className="flex min-w-0 items-end gap-1 overflow-x-auto px-2 pt-1">
      <div role="tablist" aria-label="Worksheets" className="flex min-w-0 items-end">
        {tabs.map((tab) => {
          const selected = tab.id === activeId;
          return (
            <div
              key={tab.id}
              className={`group flex h-8 shrink-0 items-center rounded-t-md border border-b-0 text-sm ${
                selected
                  ? "border-sf-divider bg-background font-medium text-ink"
                  : "border-transparent text-muted-foreground hover:bg-muted"
              }`}
            >
              {editing === tab.id ? (
                <input
                  aria-label="Worksheet name"
                  // Rename starts on purpose (double-click or F2), so the field takes focus.
                  // eslint-disable-next-line jsx-a11y/no-autofocus
                  autoFocus
                  value={draft}
                  maxLength={60}
                  onChange={(event) => setDraft(event.target.value)}
                  onBlur={() => finishRename(tab.id, true)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") finishRename(tab.id, true);
                    else if (event.key === "Escape") finishRename(tab.id, false);
                  }}
                  className={`mx-1 h-6 w-36 rounded border border-input bg-background px-1 text-sm ${focusRing}`}
                />
              ) : (
                <button
                  type="button"
                  role="tab"
                  id={tabId(tab.id)}
                  aria-selected={selected}
                  aria-controls={EDITOR_PANEL_ID}
                  tabIndex={selected ? 0 : -1}
                  title="Double-click or press F2 to rename; Delete closes"
                  aria-keyshortcuts="F2 Delete"
                  onClick={() => onSelect(tab.id)}
                  onDoubleClick={() => startRename(tab)}
                  onKeyDown={(event) => onKeyDown(event, tab)}
                  className={`h-full max-w-48 truncate rounded-tl-md pr-1 pl-3 ${focusRing}`}
                >
                  {tab.title}
                  {tab.id === runningId ? <span className="sr-only"> (running)</span> : null}
                </button>
              )}
              {tab.id === runningId ? null : (
                // A tablist may own only tabs, so the close control is for the pointer; the
                // keyboard closes the focused tab with Delete (aria-keyshortcuts on the tab).
                <span
                  aria-hidden="true"
                  title={`Close ${tab.title}`}
                  data-testid="close-tab"
                  onClick={() => onClose(tab.id)}
                  className="mr-1 inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-sf-divider hover:text-ink"
                >
                  <X className="size-3.5" />
                </span>
              )}
            </div>
          );
        })}
      </div>
      <button
        type="button"
        aria-label="New worksheet"
        title="New worksheet"
        onClick={onNew}
        className={`mb-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-ink ${focusRing}`}
      >
        <Plus aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}
