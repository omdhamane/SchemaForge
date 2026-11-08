/**
 * One relationship (foreign key) in the Properties panel (T066, FR-043, FR-044): its derived
 * description, ON DELETE / ON UPDATE, an optional name (derived name as placeholder), and delete.
 * Cardinality is shown but never editable (FR-053).
 */
import { Trash2 } from "lucide-react";
import { useId, useMemo } from "react";
import { useEditor } from "@/app/store";
import { REFERENTIAL_ACTIONS } from "@/components/dialogs/CreateRelationshipDialog";
import { highlightClass, useIssueHighlightLookup } from "@/app/useIssueHighlight";
import { IssueBadge } from "@/components/validation/IssueBadge";
import { relationshipLabel } from "@/domain/cardinality";
import { deleteForeignKey, updateForeignKey } from "@/domain/commands/fkCommands";
import type { ForeignKey } from "@/domain/model";
import { deriveNames } from "@/domain/naming";
import { Field, IconButton, OptionalTextField, selectClass } from "./fields";

export function ForeignKeyProperties({ fk }: { fk: ForeignKey }) {
  const model = useEditor((s) => s.model);
  const dispatch = useEditor((s) => s.dispatch);
  const names = useMemo(() => deriveNames(model), [model]);
  const label = relationshipLabel(model, fk);
  const severity = useIssueHighlightLookup()(fk.id);
  const onDeleteId = `fk-on-delete-${fk.id}`;
  const onUpdateId = useId();
  const derivedName = fk.name ?? names.get(fk.id) ?? "";

  return (
    <div
      role="group"
      aria-label={label}
      data-fk-id={fk.id}
      data-issue-target={fk.id}
      data-issue-highlight={severity ?? undefined}
      tabIndex={-1}
      className={`flex flex-col gap-2 rounded-md border border-border p-3 ${highlightClass(severity)}`}
    >
      <IssueBadge severity={severity} />
      <p className="text-sm text-ink">{label}</p>
      <div className="grid grid-cols-2 gap-2">
        <Field label="On delete" htmlFor={onDeleteId}>
          <select
            id={onDeleteId}
            className={selectClass}
            value={fk.onDelete}
            onChange={(e) =>
              dispatch(
                updateForeignKey(fk.id, { onDelete: e.target.value as ForeignKey["onDelete"] }),
              )
            }
          >
            {REFERENTIAL_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </Field>
        <Field label="On update" htmlFor={onUpdateId}>
          <select
            id={onUpdateId}
            className={selectClass}
            value={fk.onUpdate}
            onChange={(e) =>
              dispatch(
                updateForeignKey(fk.id, { onUpdate: e.target.value as ForeignKey["onDelete"] }),
              )
            }
          >
            {REFERENTIAL_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="flex items-end gap-1">
        <div className="min-w-0 flex-1">
          <OptionalTextField
            label="Relationship name"
            value={fk.name}
            placeholder={names.get(fk.id)}
            onCommit={(name) => {
              const result = dispatch(updateForeignKey(fk.id, { name }));
              return result.ok ? null : result.reason;
            }}
          />
        </div>
        <IconButton
          label={`Delete relationship ${derivedName}`}
          tone="danger"
          onClick={() => dispatch(deleteForeignKey(fk.id))}
        >
          <Trash2 aria-hidden="true" className="size-4" />
        </IconButton>
      </div>
    </div>
  );
}
