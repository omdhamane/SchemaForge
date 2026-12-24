/**
 * Transient UI state that is not part of the model: dialogs (delete confirmation, relationship
 * form, unsaved changes, errors), the issues panel, canvas reveal requests, the issue highlight,
 * and deferred focus requests (e.g. focus the new table's name field after `table.create`).
 */
import { createContext, useContext, type ReactNode } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { openPanelOf } from "./panels";
import { openSectionOf } from "./propertiesSections";
import type { Severity, TargetKind } from "@/domain/validation/engine";

export interface ConfirmRequest {
  title: string;
  description: string;
  /** Items that will also be removed or changed, listed in the dialog. */
  items: string[];
  confirmLabel: string;
  onConfirm(): void;
  /** Element to focus when the dialog closes; falls back to the canvas tab stop if detached. */
  returnFocus: HTMLElement | null;
  /** Feature 017: moves focus when the dialog closes instead of `returnFocus` (data grid rows). */
  focusAfter?(): void;
}

export interface RelationshipRequest {
  childTableId: string | null;
  parentTableId: string | null;
  /** The child column it starts from (a column's menu; feature 006, FR-021). */
  childColumnId: string | null;
  /** Element to focus when the form closes (falls back to the canvas tab stop). */
  returnFocus: HTMLElement | null;
}

export interface AlertRequest {
  title: string;
  message: string;
}

/** Element highlighted because the user activated a validation issue (T083). */
export interface IssueHighlight {
  targetKind: TargetKind;
  targetId: string;
  tableId: string | null;
  severity: Severity;
}

export interface UiState {
  /** Issues panel open (FR-070). */
  issuesOpen: boolean;
  setIssuesOpen(open: boolean): void;
  /** Request for the canvas to center a table; `nonce` changes on every request (FR-071). */
  reveal: { tableId: string; nonce: number } | null;
  revealTable(tableId: string): void;
  issueHighlight: IssueHighlight | null;
  setIssueHighlight(highlight: IssueHighlight | null): void;
  confirm: ConfirmRequest | null;
  /** Error alert, e.g. a file that cannot be opened (FR-084). */
  alert: AlertRequest | null;
  openAlert(alert: AlertRequest): void;
  closeAlert(): void;
  /** Pending "Discard unsaved changes?" question; resolved with the user's answer (FR-085). */
  unsaved: { resolve(discard: boolean): void } | null;
  askDiscard(): Promise<boolean>;
  answerDiscard(discard: boolean): void;
  /** Name of the open file, or null for a new, never-saved model. */
  fileName: string | null;
  setFileName(name: string | null): void;
  /** Open Create Relationship form, if any (T064). */
  relationship: RelationshipRequest | null;
  openRelationship(init: {
    childTableId?: string | null;
    parentTableId?: string | null;
    childColumnId?: string | null;
  }): void;
  closeRelationship(): void;
  openConfirm(request: Omit<ConfirmRequest, "returnFocus">): void;
  closeConfirm(): void;
  /** Keyboard shortcuts dialog (T097, FR-092). */
  shortcutsOpen: boolean;
  setShortcutsOpen(open: boolean): void;
  /** Command palette (T096, Ctrl/Cmd+K). */
  paletteOpen: boolean;
  setPaletteOpen(open: boolean): void;
  /**
   * Element focused when the palette, shortcuts dialog or unsaved-changes question opened; focus
   * returns there on close.
   */
  dialogReturnFocus: HTMLElement | null;
  /** The table or column name being edited in place on the canvas (feature 006, FR-016, FR-017). */
  inlineEdit: InlineEdit | null;
  setInlineEdit(edit: InlineEdit | null): void;
  /** Search Nodes dialog (feature 006, FR-026). */
  searchOpen: boolean;
  setSearchOpen(open: boolean): void;
  /** The table whose Move dialog is open (feature 006, FR-041). */
  moveTableId: string | null;
  setMoveTable(tableId: string | null): void;
}

export interface InlineEdit {
  kind: "table" | "column";
  id: string;
}

export type UiStore = StoreApi<UiState>;

const activeElement = () =>
  document.activeElement instanceof HTMLElement && document.activeElement !== document.body
    ? document.activeElement
    : null;

export function createUiStore(): UiStore {
  return createStore<UiState>()((set, get) => ({
    issuesOpen: false,
    setIssuesOpen: (issuesOpen) => set({ issuesOpen }),
    reveal: null,
    revealTable: (tableId) => set({ reveal: { tableId, nonce: (get().reveal?.nonce ?? 0) + 1 } }),
    issueHighlight: null,
    setIssueHighlight: (issueHighlight) => set({ issueHighlight }),
    confirm: null,
    alert: null,
    openAlert: (alert) => set({ alert }),
    closeAlert: () => set({ alert: null }),
    unsaved: null,
    askDiscard: () =>
      new Promise<boolean>((resolve) => {
        get().unsaved?.resolve(false);
        set({ unsaved: { resolve }, dialogReturnFocus: activeElement() });
      }),
    answerDiscard: (discard) => {
      get().unsaved?.resolve(discard);
      set({ unsaved: null });
    },
    fileName: null,
    setFileName: (fileName) => set({ fileName }),
    relationship: null,
    openRelationship: (init) =>
      set({
        relationship: {
          childTableId: init.childTableId ?? null,
          parentTableId: init.parentTableId ?? null,
          childColumnId: init.childColumnId ?? null,
          returnFocus:
            document.activeElement instanceof HTMLElement ? document.activeElement : null,
        },
      }),
    closeRelationship: () => set({ relationship: null }),
    openConfirm: (request) =>
      set({
        confirm: {
          ...request,
          returnFocus:
            document.activeElement instanceof HTMLElement ? document.activeElement : null,
        },
      }),
    closeConfirm: () => set({ confirm: null }),
    shortcutsOpen: false,
    setShortcutsOpen: (shortcutsOpen) =>
      set(
        shortcutsOpen ? { shortcutsOpen, dialogReturnFocus: activeElement() } : { shortcutsOpen },
      ),
    paletteOpen: false,
    setPaletteOpen: (paletteOpen) =>
      set(paletteOpen ? { paletteOpen, dialogReturnFocus: activeElement() } : { paletteOpen }),
    dialogReturnFocus: null,
    inlineEdit: null,
    setInlineEdit: (inlineEdit) => set({ inlineEdit }),
    searchOpen: false,
    setSearchOpen: (searchOpen) =>
      set(searchOpen ? { searchOpen, dialogReturnFocus: activeElement() } : { searchOpen }),
    moveTableId: null,
    setMoveTable: (moveTableId) =>
      set(moveTableId ? { moveTableId, dialogReturnFocus: activeElement() } : { moveTableId }),
  }));
}

export const uiStore: UiStore = createUiStore();

const UiStoreContext = createContext<UiStore>(uiStore);

/** Supplies a specific UI store (tests); the app uses the default `uiStore`. */
export function UiStoreProvider({ store, children }: { store: UiStore; children: ReactNode }) {
  return <UiStoreContext.Provider value={store}>{children}</UiStoreContext.Provider>;
}

export function useUiStoreApi(): UiStore {
  return useContext(UiStoreContext);
}

/** Subscribes to a slice of UI state. */
export function useUi<T>(selector: (state: UiState) => T): T {
  return useStore(useUiStoreApi(), selector);
}

/**
 * Focuses the element with `id` after React has rendered it (two animation frames: one for the
 * commit, one for layout). Returns a promise for tests.
 */
export function focusLater(id: string): Promise<void> {
  const focus = (element: HTMLElement | null) => {
    if (element instanceof HTMLInputElement) element.select();
    element?.focus();
  };
  return new Promise((resolve) => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const element = document.getElementById(id);
        // Inside a collapsed side panel (feature 009, FR-010) or a closed properties section
        // (feature 006, FR-028): open it, then focus.
        const expanded = openPanelOf(element);
        if (openSectionOf(element) || expanded) {
          requestAnimationFrame(() => {
            focus(document.getElementById(id));
            resolve();
          });
          return;
        }
        focus(element);
        resolve();
      }),
    );
  });
}

/**
 * Focuses the element with `id` now, in the same event (feature 006). For focus moves that follow
 * a key press (Enter adds a column, Escape removes it): render first with `flushSync`, then call
 * this, so the next key press can't arrive before focus has moved (as with `focusLater`).
 */
export function focusNow(id: string): void {
  const element = document.getElementById(id);
  if (element instanceof HTMLInputElement) element.select();
  element?.focus();
}

/** Focuses the canvas's single tab stop (the focused table, or the empty canvas). */
export function focusCanvas(): void {
  document.querySelector<HTMLElement>('[data-region="canvas"] [data-region-focus]')?.focus();
}

/** Stable DOM IDs for focus targets. */
export const domIds = {
  tableName: "properties-table-name",
  columnName: (columnId: string) => `column-name-${columnId}`,
  inlineName: (kind: "table" | "column", id: string) => `inline-${kind}-name-${id}`,
};
