/**
 * Column type picker with search (feature 006, T035; FR-019, contracts/ui-commands.md "Type
 * picker"). A WAI-ARIA 1.2 combobox: a text input (`role="combobox"`) that controls a listbox.
 * Typing filters the types (substring, case-insensitive); Down and Up move the active option;
 * Enter chooses (the exact match first, else the active option); Escape closes and keeps the old
 * value; Tab and leaving the field choose nothing. Each choice is one change (one history entry).
 *
 * Built without cmdk (research R6 suggested it): a plain input and listbox needs no portal or
 * popover, and keeps the field in the panel's tab order.
 */
import { ChevronDown } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { DATA_TYPES, type DataType } from "@/domain/dataTypes";
import { selectClass } from "./fields";

export function TypeCombobox({
  id,
  value,
  onChange,
}: {
  id: string;
  value: DataType;
  onChange(type: DataType): void;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? DATA_TYPES.filter((type) => type.toLowerCase().includes(q)) : [...DATA_TYPES];
  }, [query]);

  const openList = (text: string) => {
    setQuery(text);
    setOpen(true);
    const q = text.trim().toLowerCase();
    const list = q ? DATA_TYPES.filter((t) => t.toLowerCase().includes(q)) : [...DATA_TYPES];
    const exact = list.findIndex((t) => t === q);
    const current = list.indexOf(value);
    setActive(exact !== -1 ? exact : q ? 0 : Math.max(0, current));
  };
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const choose = (type: DataType | undefined) => {
    close();
    if (type && type !== value) onChange(type);
  };
  const optionId = (index: number) => `${listId}-option-${index}`;

  return (
    <div className="relative">
      <input
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && options[active] ? optionId(active) : undefined}
        autoComplete="off"
        spellCheck={false}
        className={`${selectClass} pr-7 font-mono`}
        value={open ? query : value}
        onChange={(event) => openList(event.target.value)}
        onClick={() => (open ? close() : openList(""))}
        onBlur={close}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) return openList("");
            const step = event.key === "ArrowDown" ? 1 : -1;
            setActive((i) => Math.min(options.length - 1, Math.max(0, i + step)));
          } else if (event.key === "Enter") {
            if (!open) return;
            event.preventDefault();
            const q = query.trim().toLowerCase();
            choose(options.find((t) => t === q) ?? options[active]);
          } else if (event.key === "Escape") {
            if (!open) return;
            event.preventDefault();
            event.stopPropagation();
            close();
          } else if (event.key === "Tab") {
            close();
          }
        }}
      />
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-2 right-2 size-4 text-muted-foreground"
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Types"
        hidden={!open}
        className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-input border border-card-border bg-popover py-1 text-sm shadow-popover"
      >
        {options.length === 0 ? (
          <li role="presentation" className="px-2 py-1 text-muted-foreground">
            No matching type
          </li>
        ) : (
          options.map((type, index) => (
            <li
              key={type}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              // Keep focus in the input; choose on mouse down, before the input blurs.
              onMouseDown={(event) => {
                event.preventDefault();
                choose(type);
              }}
              className={`cursor-pointer px-2 py-1 font-mono ${index === active ? "bg-muted text-ink" : "text-ink"} ${type === value ? "font-semibold" : ""}`}
            >
              {type}
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
