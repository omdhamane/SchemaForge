/**
 * Create Relationship form (T064, FR-040–FR-043, FR-054). Steps: child table → parent table →
 * parent key (primary key, unique constraint, or unique index) → a child column for each key
 * column → ON DELETE / ON UPDATE. The blocking reason from `checkForeignKey` is shown inline and
 * the Create button stays disabled until the relationship is valid (FR-041). There is no direct
 * many-to-many option; the helper text points to junction tables (FR-054).
 *
 * Opened by `R`, the Modeling Tools "Relationship" button, the Properties "Add relationship"
 * button, or dragging between table handles (prefilled) — all the same form (VIII.2).
 */
import { useId, useMemo, useState } from "react";
import { useStore } from "zustand";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, selectClass } from "@/components/properties/fields";
import { useEditor, useEditorStoreApi } from "@/app/store";
import { focusCanvas, uiStore, type RelationshipRequest } from "@/app/ui";
import {
  checkForeignKey,
  createForeignKey,
  parentKeyCandidates,
} from "@/domain/commands/fkCommands";
import { findTable, type ForeignKey } from "@/domain/model";
import { historyAnnouncer } from "@/app/history/announcer";
import { relationshipSummary } from "@/app/relationshipSummary";

export const REFERENTIAL_ACTIONS: ReadonlyArray<ForeignKey["onDelete"]> = [
  "NO ACTION",
  "RESTRICT",
  "CASCADE",
  "SET NULL",
  "SET DEFAULT",
];

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

function RelationshipForm({ request }: { request: RelationshipRequest }) {
  const store = useEditorStoreApi();
  const model = useEditor((s) => s.model);
  const close = useStore(uiStore, (s) => s.closeRelationship);
  const ids = { child: useId(), parent: useId(), key: useId(), del: useId(), upd: useId() };

  const [childTableId, setChildTableId] = useState(request.childTableId ?? "");
  const [parentTableId, setParentTableId] = useState(request.parentTableId ?? "");
  const [keyId, setKeyId] = useState("");
  const [pairs, setPairs] = useState<Record<string, string>>({});
  // From a column's menu (feature 006, FR-021): that column pairs with the first key column.
  const [sourceColumnId, setSourceColumnId] = useState(request.childColumnId ?? "");
  const [onDelete, setOnDelete] = useState<ForeignKey["onDelete"]>("NO ACTION");
  const [onUpdate, setOnUpdate] = useState<ForeignKey["onDelete"]>("NO ACTION");

  const tables = model.schema.tables;
  const child = findTable(model, childTableId);
  const parent = findTable(model, parentTableId);
  const candidates = useMemo(
    () => parentKeyCandidates(model, parentTableId),
    [model, parentTableId],
  );
  const key = candidates.find((k) => k.id === keyId) ?? candidates[0];

  // Default each pairing to a child column named <parent>_<column>, when the user has not chosen.
  const childColumnFor = (parentColumnId: string): string => {
    if (pairs[parentColumnId] !== undefined) return pairs[parentColumnId];
    if (sourceColumnId && key?.columnIds[0] === parentColumnId) return sourceColumnId;
    const parentColumn = parent?.columns.find((c) => c.id === parentColumnId);
    const guess = child?.columns.find((c) => c.name === `${parent?.name}_${parentColumn?.name}`);
    return guess?.id ?? "";
  };

  const childColumnIds = key ? key.columnIds.map(childColumnFor) : [];
  const complete = Boolean(child && parent && key && childColumnIds.every((id) => id !== ""));
  const input = key
    ? {
        childTableId,
        childColumnIds,
        parentTableId,
        parentColumnIds: key.columnIds,
        onDelete,
        onUpdate,
      }
    : null;

  let reason: string | null = null;
  if (parent && candidates.length === 0) {
    reason = `The referenced columns of ${parent.name || "(unnamed)"} must be its primary key, a unique constraint, or a unique index — it has none.`;
  } else if (complete && input) {
    reason = checkForeignKey(model, input);
  }
  const canCreate = complete && reason === null;

  const summary = complete && input && reason === null ? relationshipSummary(model, input) : null;

  const create = () => {
    if (!input || !canCreate) return;
    const before = new Set(store.getState().model.schema.foreignKeys.map((fk) => fk.id));
    const result = store.getState().dispatch(createForeignKey(input));
    if (!result.ok) return;
    close();
    // Select and announce the new relationship (feature 006, FR-024).
    const created = result.model.schema.foreignKeys.find((fk) => !before.has(fk.id));
    if (created) store.getState().select({ kind: "foreignKey", id: created.id });
    uiStore.getState().revealTable(childTableId);
    historyAnnouncer
      .getState()
      .announce(
        `Relationship ${child?.name || "(unnamed)"} → ${parent?.name || "(unnamed)"} created`,
      );
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        create();
      }}
    >
      <Field label="Child table" htmlFor={ids.child}>
        <select
          id={ids.child}
          className={selectClass}
          value={childTableId}
          onChange={(e) => {
            setChildTableId(e.target.value);
            setPairs({});
            setSourceColumnId("");
          }}
        >
          <option value="" disabled>
            Choose the table that holds the foreign key…
          </option>
          {tables.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name || "(unnamed)"}
            </option>
          ))}
        </select>
      </Field>

      <Field label="Parent table" htmlFor={ids.parent}>
        <select
          id={ids.parent}
          className={selectClass}
          value={parentTableId}
          onChange={(e) => {
            setParentTableId(e.target.value);
            setKeyId("");
            setPairs({});
          }}
        >
          <option value="" disabled>
            Choose the referenced table…
          </option>
          {tables.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name || "(unnamed)"}
            </option>
          ))}
        </select>
      </Field>

      {candidates.length > 0 ? (
        <Field label="Parent key" htmlFor={ids.key}>
          <select
            id={ids.key}
            className={selectClass}
            value={key?.id ?? ""}
            onChange={(e) => {
              setKeyId(e.target.value);
              setPairs({});
            }}
          >
            {candidates.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
      ) : null}

      {key && child && parent ? (
        <fieldset className="flex flex-col gap-2 rounded-md border border-border p-3">
          <legend className="px-1 text-xs font-medium text-muted-foreground">Column pairing</legend>
          {key.columnIds.map((parentColumnId) => {
            const parentColumn = parent.columns.find((c) => c.id === parentColumnId);
            const name = parentColumn?.name || "(unnamed)";
            const selectId = `${ids.key}-${parentColumnId}`;
            return (
              <Field key={parentColumnId} label={`Child column for ${name}`} htmlFor={selectId}>
                <select
                  id={selectId}
                  className={selectClass}
                  value={childColumnFor(parentColumnId)}
                  onChange={(e) =>
                    setPairs((current) => ({ ...current, [parentColumnId]: e.target.value }))
                  }
                >
                  <option value="" disabled>
                    Choose a column of {child.name || "(unnamed)"}…
                  </option>
                  {child.columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || "(unnamed)"} ({c.dataType})
                    </option>
                  ))}
                </select>
              </Field>
            );
          })}
        </fieldset>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <Field label="On delete" htmlFor={ids.del}>
          <select
            id={ids.del}
            className={selectClass}
            value={onDelete}
            onChange={(e) => setOnDelete(e.target.value as ForeignKey["onDelete"])}
          >
            {REFERENTIAL_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </Field>
        <Field label="On update" htmlFor={ids.upd}>
          <select
            id={ids.upd}
            className={selectClass}
            value={onUpdate}
            onChange={(e) => setOnUpdate(e.target.value as ForeignKey["onDelete"])}
          >
            {REFERENTIAL_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {reason ? (
        <p role="alert" className="text-sm font-medium text-error">
          {reason}
        </p>
      ) : null}

      {/* Feature 006 (FR-023): what the relationship means, updated as the choices change. */}
      <p
        role="status"
        aria-live="polite"
        data-testid="relationship-summary"
        className={summary ? "rounded-input bg-sf-surface-muted p-2 text-sm text-ink" : "sr-only"}
      >
        {summary ?? ""}
      </p>

      <p className="text-xs text-muted-foreground">
        Cardinality (one-to-one or one-to-many) follows from your keys. For a many-to-many
        relationship, create a junction table with two relationships.
      </p>

      <DialogFooter>
        <button
          type="button"
          onClick={close}
          className={`${focusRing} inline-flex h-8 items-center rounded-md border border-input px-3 text-sm text-ink hover:bg-muted`}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!canCreate}
          className={`${focusRing} inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-sf-navy-hover disabled:cursor-not-allowed disabled:opacity-60`}
        >
          Create relationship
        </button>
      </DialogFooter>
    </form>
  );
}

export function CreateRelationshipDialog() {
  const request = useStore(uiStore, (s) => s.relationship);
  const close = useStore(uiStore, (s) => s.closeRelationship);

  return (
    <Dialog open={request !== null} onOpenChange={(open) => (open ? undefined : close())}>
      {request ? (
        <DialogContent
          className="max-h-[90vh] overflow-y-auto sm:max-w-md"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (request.returnFocus?.isConnected) request.returnFocus.focus();
            else focusCanvas();
          }}
        >
          <DialogHeader>
            <DialogTitle>Create relationship</DialogTitle>
            <DialogDescription>
              A foreign key from columns of the child table to a key of the parent table.
            </DialogDescription>
          </DialogHeader>
          <RelationshipForm request={request} />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
