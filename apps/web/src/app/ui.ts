/**
 * Transient UI state that is not part of the model: the delete-confirmation dialog (FR-013) and
 * deferred focus requests (e.g. focus the new table's name field after `table.create`).
 */
import { createStore, type StoreApi } from "zustand/vanilla";

export interface ConfirmRequest {
  title: string;
  description: string;
  /** Items that will also be removed or changed, listed in the dialog. */
  items: string[];
  confirmLabel: string;
  onConfirm(): void;
  /** Element to focus when the dialog closes; falls back to the canvas tab stop if detached. */
  returnFocus: HTMLElement | null;
}

export interface RelationshipRequest {
  childTableId: string | null;
  parentTableId: string | null;
  /** Element to focus when the form closes (falls back to the canvas tab stop). */
  returnFocus: HTMLElement | null;
}

export interface AlertRequest {
  title: string;
  message: string;
}

export interface UiState {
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
  openRelationship(init: { childTableId?: string | null; parentTableId?: string | null }): void;
  closeRelationship(): void;
  openConfirm(request: Omit<ConfirmRequest, "returnFocus">): void;
  closeConfirm(): void;
}

export type UiStore = StoreApi<UiState>;

export function createUiStore(): UiStore {
  return createStore<UiState>()((set, get) => ({
    confirm: null,
    alert: null,
    openAlert: (alert) => set({ alert }),
    closeAlert: () => set({ alert: null }),
    unsaved: null,
    askDiscard: () =>
      new Promise<boolean>((resolve) => {
        get().unsaved?.resolve(false);
        set({ unsaved: { resolve } });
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
  }));
}

export const uiStore: UiStore = createUiStore();

/**
 * Focuses the element with `id` after React has rendered it (two animation frames: one for the
 * commit, one for layout). Returns a promise for tests.
 */
export function focusLater(id: string): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const element = document.getElementById(id);
        if (element instanceof HTMLInputElement) element.select();
        element?.focus();
        resolve();
      }),
    );
  });
}

/** Focuses the canvas's single tab stop (the focused table, or the empty canvas). */
export function focusCanvas(): void {
  document.querySelector<HTMLElement>('[data-region="canvas"] [data-region-focus]')?.focus();
}

/** Stable DOM IDs for focus targets. */
export const domIds = {
  tableName: "properties-table-name",
  columnName: (columnId: string) => `column-name-${columnId}`,
};
