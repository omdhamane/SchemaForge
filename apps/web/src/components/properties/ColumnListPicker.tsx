/**
 * Ordered column picker for primary keys, unique constraints, and indexes (FR-030, FR-032,
 * FR-034). Selected columns are an ordered list with move/remove buttons; a native select adds a
 * column. No drag-and-drop is needed (FR-090).
 */
import { ArrowDown, ArrowUp, X } from "lucide-react";
import type { Column } from "@/domain/model";
import { IconButton, selectClass } from "./fields";

export interface ColumnListPickerProps {
  id?: string;
  columns: readonly Column[];
  selected: readonly string[];
  /** Accessible name of the list, e.g. "Primary key columns". */
  listLabel: string;
  /** Accessible name of the add select, e.g. "Add column to primary key". */
  addLabel: string;
  /** What the list belongs to, for button labels, e.g. "primary key". */
  ownerLabel: string;
  /** Keep at least one column (unique constraints and indexes cannot be empty). */
  minOne?: boolean;
  emptyText?: string;
  onChange(columnIds: string[]): void;
}

export function ColumnListPicker({
  id,
  columns,
  selected,
  listLabel,
  addLabel,
  ownerLabel,
  minOne = false,
  emptyText = "No columns",
  onChange,
}: ColumnListPickerProps) {
  const byId = new Map(columns.map((c) => [c.id, c]));
  const remaining = columns.filter((c) => !selected.includes(c.id));
  const move = (index: number, direction: -1 | 1) => {
    const next = [...selected];
    const target = index + direction;
    [next[index], next[target]] = [next[target] as string, next[index] as string];
    onChange(next);
  };

  return (
    <div className="flex flex-col gap-1.5">
      {selected.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyText}</p>
      ) : (
        <ol aria-label={listLabel} className="flex flex-col gap-1">
          {selected.map((columnId, index) => {
            const name = byId.get(columnId)?.name || "(unnamed)";
            return (
              <li
                key={columnId}
                className="flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-sm"
              >
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <IconButton
                  label={`Move ${name} up in ${ownerLabel}`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp aria-hidden="true" className="size-3.5" />
                </IconButton>
                <IconButton
                  label={`Move ${name} down in ${ownerLabel}`}
                  disabled={index === selected.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown aria-hidden="true" className="size-3.5" />
                </IconButton>
                <IconButton
                  label={`Remove ${name} from ${ownerLabel}`}
                  disabled={minOne && selected.length === 1}
                  onClick={() => onChange(selected.filter((id) => id !== columnId))}
                >
                  <X aria-hidden="true" className="size-3.5" />
                </IconButton>
              </li>
            );
          })}
        </ol>
      )}
      {remaining.length > 0 ? (
        <select
          id={id}
          aria-label={addLabel}
          className={selectClass}
          value=""
          onChange={(e) => {
            if (e.target.value) onChange([...selected, e.target.value]);
          }}
        >
          <option value="" disabled>
            {addLabel}…
          </option>
          {remaining.map((column) => (
            <option key={column.id} value={column.id}>
              {column.name || "(unnamed)"}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}
