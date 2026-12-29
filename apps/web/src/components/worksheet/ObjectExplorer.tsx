/**
 * The worksheet's object explorer: the session's schema → tables → columns as a WAI-ARIA tree,
 * with each column's type and primary or foreign key, and a search field that filters it.
 *
 * - Click a name to insert it at the editor's cursor; double-click a table to insert
 *   `SELECT * FROM <table> LIMIT 100`.
 * - Keyboard: arrows move and expand or collapse, Home and End, Enter inserts the name,
 *   Shift+Enter on a table inserts the SELECT.
 */
import { ChevronDown, ChevronRight, Database, KeyRound, Link2, Search, Table2 } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { quoteIdent, selectFrom } from "@/app/worksheet/statements";
import type { WorksheetTable } from "@/app/worksheet/worksheetApi";
import { TypeIcon } from "./TypeIcon";

export interface KeyInfo {
  /** Table name → its primary-key column names. */
  primary: Map<string, Set<string>>;
  /** Table name → column name → the table it references. */
  foreign: Map<string, Map<string, string>>;
}

interface Node {
  key: string;
  level: 1 | 2 | 3;
  label: string;
  /** What Enter or a click inserts. */
  insert: string;
  table?: string;
  type?: string;
  primary?: boolean;
  references?: string;
  expandable: boolean;
  expanded: boolean;
  setSize: number;
  posInSet: number;
}

const SCHEMA = "public";
const DOUBLE_CLICK_MS = 250;

export function ObjectExplorer({
  id,
  tables,
  keys,
  onInsert,
}: {
  id: string;
  tables: readonly WorksheetTable[];
  keys: KeyInfo;
  onInsert(text: string, what: string): void;
}) {
  const helpId = useId();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([`s:${SCHEMA}`]));
  const [focused, setFocused] = useState(`s:${SCHEMA}`);
  const items = useRef(new Map<string, HTMLLIElement>());
  const clickTimer = useRef<number | null>(null);

  const nodes = useMemo(() => {
    const q = query.trim().toLowerCase();
    const searching = q.length > 0;
    const visible = tables.filter(
      (t) =>
        !searching ||
        t.name.toLowerCase().includes(q) ||
        t.columns.some((c) => c.name.toLowerCase().includes(q)),
    );
    const list: Node[] = [];
    const schemaOpen = searching || expanded.has(`s:${SCHEMA}`);
    list.push({
      key: `s:${SCHEMA}`,
      level: 1,
      label: SCHEMA,
      insert: SCHEMA,
      expandable: true,
      expanded: schemaOpen,
      setSize: 1,
      posInSet: 1,
    });
    if (!schemaOpen) return list;
    visible.forEach((table, t) => {
      const key = `t:${table.name}`;
      const columnHit = searching && !table.name.toLowerCase().includes(q);
      const open = expanded.has(key) || columnHit;
      list.push({
        key,
        level: 2,
        label: table.name,
        insert: quoteIdent(table.name),
        table: table.name,
        expandable: table.columns.length > 0,
        expanded: open,
        setSize: visible.length,
        posInSet: t + 1,
      });
      if (!open) return;
      const columns = columnHit
        ? table.columns.filter((c) => c.name.toLowerCase().includes(q))
        : table.columns;
      columns.forEach((column, c) => {
        const references = keys.foreign.get(table.name)?.get(column.name);
        list.push({
          key: `c:${table.name}.${column.name}`,
          level: 3,
          label: column.name,
          insert: quoteIdent(column.name),
          type: column.type,
          primary: keys.primary.get(table.name)?.has(column.name) ?? false,
          ...(references ? { references } : {}),
          expandable: false,
          expanded: false,
          setSize: columns.length,
          posInSet: c + 1,
        });
      });
    });
    return list;
  }, [tables, keys, query, expanded]);

  const active = nodes.some((n) => n.key === focused) ? focused : nodes[0]!.key;

  const moveTo = (key: string) => {
    setFocused(key);
    items.current.get(key)?.focus();
  };

  const toggle = (node: Node, open = !node.expanded) => {
    if (!node.expandable) return;
    setExpanded((current) => {
      const next = new Set(current);
      if (open) next.add(node.key);
      else next.delete(node.key);
      return next;
    });
  };

  const insert = (node: Node) => onInsert(node.insert, node.label);
  const insertSelect = (node: Node) => {
    if (node.table) onInsert(selectFrom(node.table), `SELECT from ${node.table}`);
  };

  const onKeyDown = (event: React.KeyboardEvent, node: Node, index: number) => {
    const parent = () => {
      for (let i = index - 1; i >= 0; i--) if (nodes[i]!.level < node.level) return nodes[i]!;
      return null;
    };
    switch (event.key) {
      case "ArrowDown":
        if (index < nodes.length - 1) moveTo(nodes[index + 1]!.key);
        break;
      case "ArrowUp":
        if (index > 0) moveTo(nodes[index - 1]!.key);
        break;
      case "ArrowRight":
        if (node.expandable && !node.expanded) toggle(node, true);
        else if (node.expanded && nodes[index + 1]) moveTo(nodes[index + 1]!.key);
        break;
      case "ArrowLeft":
        if (node.expanded) toggle(node, false);
        else {
          const up = parent();
          if (up) moveTo(up.key);
        }
        break;
      case "Home":
        moveTo(nodes[0]!.key);
        break;
      case "End":
        moveTo(nodes.at(-1)!.key);
        break;
      case "Enter":
        if (event.shiftKey && node.level === 2) insertSelect(node);
        else insert(node);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const onClick = (node: Node) => {
    setFocused(node.key);
    if (node.level !== 2) {
      insert(node);
      return;
    }
    // A table waits briefly, so a double-click inserts the SELECT instead of the name twice.
    if (clickTimer.current !== null) window.clearTimeout(clickTimer.current);
    clickTimer.current = window.setTimeout(() => {
      clickTimer.current = null;
      insert(node);
    }, DOUBLE_CLICK_MS);
  };

  const onDoubleClick = (node: Node) => {
    if (clickTimer.current !== null) window.clearTimeout(clickTimer.current);
    clickTimer.current = null;
    if (node.level === 2) insertSelect(node);
  };

  /** Spoken after the name: the kind or type, and the keys (shown as icons). */
  const extra = (node: Node) =>
    [
      node.level === 1 ? "schema" : node.level === 2 ? "table" : node.type,
      node.primary ? "primary key" : null,
      node.references ? `foreign key to ${node.references}` : null,
    ].filter(Boolean);

  return (
    <div id={id} className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex flex-col gap-2 border-b border-sf-divider p-3">
        <h2 className="text-caption font-semibold tracking-wide text-muted-foreground uppercase">
          Objects
        </h2>
        <label className="relative block">
          <span className="sr-only">Search objects</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search tables and columns"
            className="h-8 w-full rounded-input border border-input bg-background pr-2 pl-7 text-body-sm text-ink placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-auto py-1">
        {nodes.length === 1 && query.trim() ? (
          <p className="px-3 py-2 text-body-sm text-muted-foreground">No objects match.</p>
        ) : null}
        <ul role="tree" aria-label="Objects" aria-describedby={helpId} className="text-body-sm">
          {nodes.map((node, index) => (
            <li
              key={node.key}
              ref={(element) => {
                if (element) items.current.set(node.key, element);
                else items.current.delete(node.key);
              }}
              role="treeitem"
              // The visible name first, then its kind or type and keys (shown as icons).
              aria-label={[node.label, ...extra(node)].join(", ")}
              aria-level={node.level}
              aria-setsize={node.setSize}
              aria-posinset={node.posInSet}
              aria-expanded={node.expandable ? node.expanded : undefined}
              aria-selected={node.key === active}
              tabIndex={node.key === active ? 0 : -1}
              onKeyDown={(event) => onKeyDown(event, node, index)}
              onClick={() => onClick(node)}
              onDoubleClick={() => onDoubleClick(node)}
              onFocus={() => setFocused(node.key)}
              className={[
                "flex h-7 cursor-pointer items-center gap-1.5 pr-2 text-ink select-none hover:bg-muted",
                "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
                node.level === 1 ? "pl-2" : node.level === 2 ? "pl-5" : "pl-11",
                node.key === active ? "bg-muted" : "",
              ].join(" ")}
              title={
                node.level === 2
                  ? "Click to insert the name; double-click to insert a SELECT"
                  : "Click to insert the name"
              }
            >
              {node.expandable ? (
                // A mouse shortcut for expanding; the keyboard uses the arrow keys.

                <span
                  aria-hidden="true"
                  className="inline-flex size-4 shrink-0 items-center justify-center rounded hover:bg-sf-divider"
                  onClick={(event) => {
                    event.stopPropagation();
                    setFocused(node.key);
                    toggle(node);
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                >
                  {node.expanded ? (
                    <ChevronDown className="size-3.5" />
                  ) : (
                    <ChevronRight className="size-3.5" />
                  )}
                </span>
              ) : null}
              {node.level === 1 ? (
                <Database aria-hidden="true" className="size-3.5 shrink-0 text-sf-blue-text" />
              ) : node.level === 2 ? (
                <Table2 aria-hidden="true" className="size-3.5 shrink-0 text-sf-teal-text" />
              ) : (
                <TypeIcon type={node.type ?? ""} />
              )}
              <span className="min-w-0 truncate font-mono">{node.label}</span>
              {node.primary ? (
                <KeyRound aria-hidden="true" className="size-3.5 shrink-0 text-sf-amber-text" />
              ) : null}
              {node.references ? (
                <Link2 aria-hidden="true" className="size-3.5 shrink-0 text-sf-blue-text" />
              ) : null}
              {node.type ? (
                // Drawn as generated content: the type is already in the item's name (after the
                // column name), so it mustn't count as visible text out of order.
                <span
                  aria-hidden="true"
                  data-type={node.type}
                  className="ml-auto truncate pl-2 text-caption text-muted-foreground after:content-[attr(data-type)]"
                />
              ) : null}
            </li>
          ))}
        </ul>
      </div>
      <p
        id={helpId}
        className="border-t border-sf-divider px-3 py-2 text-caption text-muted-foreground"
      >
        Click or Enter inserts a name. Double-click or Shift+Enter on a table inserts a SELECT.
      </p>
    </div>
  );
}
