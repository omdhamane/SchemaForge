/**
 * "Search schemas" (feature 015, US3; FR-006): an ARIA 1.2 combobox. Typing opens a listbox under
 * the field with up to 8 matches; ↓/↑ move the active option (aria-activedescendant), Enter opens
 * it, Esc closes (a second Esc clears, as a search field does). "No schemas match" when there are
 * none; "Show all n schemas" when there are more than 8 closes the list and hands focus to the
 * filtered grid below. Focus never leaves the field while the list is open.
 */
import { Search } from "lucide-react";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import type { Project } from "@/app/projects/projectsApi";
import { relativeTime } from "./ProjectCard";

export const SEARCH_LIMIT = 8;

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export function SchemaSearch({
  query,
  results,
  now,
  onQueryChange,
  onOpen,
  onShowAll,
}: {
  query: string;
  /** Every schema matching the query, in the grid's order. */
  results: Project[];
  now: number;
  onQueryChange(query: string): void;
  onOpen(project: Project): void;
  /** Closes the list and focuses the filtered grid. */
  onShowAll(): void;
}) {
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const shown = results.slice(0, SEARCH_LIMIT);
  const more = results.length > SEARCH_LIMIT;
  // The options: the matches, then "Show all" when there are more.
  const count = shown.length + (more ? 1 : 0);
  const expanded = open && query.trim().length > 0;
  const optionId = (index: number) => `${ids}-option-${index}`;

  useEffect(() => {
    if (active < 0) return;
    document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the id only depends on `ids`.
  }, [active]);

  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const choose = (index: number) => {
    if (index < shown.length) {
      close();
      onOpen(shown[index]!);
    } else if (more) {
      close();
      onShowAll();
    }
  };

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case "ArrowDown":
        if (!query.trim()) return;
        event.preventDefault();
        if (!expanded) {
          setOpen(true);
          setActive(count > 0 ? 0 : -1);
        } else if (count > 0) setActive((i) => (i + 1) % count);
        return;
      case "ArrowUp":
        if (!expanded || count === 0) return;
        event.preventDefault();
        setActive((i) => (i <= 0 ? count - 1 : i - 1));
        return;
      case "Enter":
        if (expanded && active >= 0) {
          event.preventDefault();
          choose(active);
        }
        return;
      case "Escape":
        // Open: close the list only (the native search field would clear the text).
        if (expanded) {
          event.preventDefault();
          close();
        }
        return;
      case "Tab":
        close();
        return;
    }
  }

  return (
    <>
      <label htmlFor={`${ids}-input`} className="block text-body-sm font-medium">
        Search schemas
      </label>
      <div className="relative mt-1">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-3 left-3 size-5 text-muted-foreground"
        />
        <input
          id={`${ids}-input`}
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={`${ids}-listbox`}
          aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
          autoComplete="off"
          value={query}
          onChange={(event) => {
            onQueryChange(event.target.value);
            setOpen(event.target.value.trim().length > 0);
            setActive(-1);
          }}
          onKeyDown={onKeyDown}
          onBlur={close}
          className={`h-11 w-full rounded-input border border-sf-input-border bg-surface pr-3 pl-10 text-body ${focusRing}`}
        />
        <ul
          id={`${ids}-listbox`}
          role="listbox"
          aria-label="Matching schemas"
          hidden={!expanded}
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-card border border-card-border bg-surface py-1 shadow-card"
        >
          {expanded && count === 0 ? (
            <li
              role="option"
              aria-disabled="true"
              aria-selected={false}
              className="px-3 py-2 text-body-sm text-muted-foreground"
            >
              No schemas match
            </li>
          ) : null}
          {expanded &&
            shown.map((project, index) => (
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- keys: the combobox
              <li
                key={project.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                // Keep focus in the field: a mouse press must not blur it before the click.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(index)}
                onMouseMove={() => setActive(index)}
                className="flex min-w-0 cursor-pointer items-baseline justify-between gap-3 px-3 py-2 text-body-sm aria-selected:bg-muted"
              >
                <span className="min-w-0 truncate font-medium text-ink" title={project.name}>
                  {project.name}
                </span>
                <span className="shrink-0 text-caption text-muted-foreground">
                  {relativeTime(project.updatedAt, now)}
                </span>
              </li>
            ))}
          {expanded && more ? (
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- keys: the combobox
            <li
              id={optionId(shown.length)}
              role="option"
              aria-selected={active === shown.length}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(shown.length)}
              onMouseMove={() => setActive(shown.length)}
              className="cursor-pointer border-t border-card-border px-3 py-2 text-body-sm font-medium text-primary aria-selected:bg-muted"
            >
              Show all {results.length} schemas
            </li>
          ) : null}
        </ul>
      </div>
    </>
  );
}
