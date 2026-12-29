/**
 * The worksheet's object explorer (feature 019; FR-004): the schema, its tables and their columns
 * with type and key icons, and a search box. A tree (WAI-ARIA tree view): arrows move and expand,
 * Enter (or a click) inserts the name at the editor's cursor, Shift+Enter (or a double-click) on a
 * table inserts `SELECT * FROM <table> LIMIT 100;`.
 */
import { ChevronDown, ChevronRight, Database, KeyRound, Link2, Search, Table2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  filterExplorer,
  quoteIdent,
  selectFrom,
  type ExplorerTable,
} from "@/app/worksheet/explorer";
import { TypeIcon } from "./TypeIcon";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring";

interface Node {
  key: string;
  level: number;
  label: string;
  insert: string | null;
  table?: string;
  expandable: boolean;
}

export function ObjectExplorer({
  schemaName,
  tables,
  onInsert,
}: {
  schemaName: string;
  tables: ExplorerTable[];
  onInsert(text: string): void;
}) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [focusKey, setFocusKey] = useState("schema");
  const tree = useRef<HTMLUListElement>(null);
  /** A table's single click waits for a possible double-click, so it doesn't insert twice. */
  const pendingClick = useRef<number | null>(null);
  const cancelPending = () => {
    if (pendingClick.current !== null) window.clearTimeout(pendingClick.current);
    pendingClick.current = null;
  };
  useEffect(() => cancelPending, []);
  const shown = useMemo(() => filterExplorer(tables, query), [tables, query]);
  const searching = query.trim().length > 0;
  // While searching, every matching table is open.
  const isOpen = (key: string) => isOpenStatic(collapsed, searching, key);

  const nodes: Node[] = useMemo(() => {
    const list: Node[] = [
      { key: "schema", level: 1, label: schemaName, insert: null, expandable: true },
    ];
    if (!isOpenStatic(collapsed, searching, "schema")) return list;
    for (const table of shown) {
      const key = `t:${table.name}`;
      list.push({
        key,
        level: 2,
        label: table.name,
        insert: quoteIdent(table.name),
        table: table.name,
        expandable: true,
      });
      if (!isOpenStatic(collapsed, searching, key)) continue;
      for (const column of table.columns)
        list.push({
          key: `c:${table.name}.${column.name}`,
          level: 3,
          label: column.name,
          insert: quoteIdent(column.name),
          expandable: false,
        });
    }
    return list;
  }, [schemaName, shown, collapsed, searching]);

  const current = nodes.some((n) => n.key === focusKey) ? focusKey : "schema";

  const toggle = (key: string, open?: boolean) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      const willOpen = open ?? next.has(key);
      if (willOpen) next.delete(key);
      else next.add(key);
      return next;
    });

  const focusNode = (key: string) => {
    setFocusKey(key);
    queueMicrotask(() =>
      tree.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus(),
    );
  };

  const onKeyDown = (event: KeyboardEvent, node: Node) => {
    const index = nodes.findIndex((n) => n.key === node.key);
    const move = (to: number) => {
      const target = nodes[Math.max(0, Math.min(nodes.length - 1, to))];
      if (target) focusNode(target.key);
    };
    switch (event.key) {
      case "ArrowDown":
        move(index + 1);
        break;
      case "ArrowUp":
        move(index - 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(nodes.length - 1);
        break;
      case "ArrowRight":
        if (node.expandable && !isOpen(node.key)) toggle(node.key, true);
        else if (node.expandable) move(index + 1);
        break;
      case "ArrowLeft":
        if (node.expandable && isOpen(node.key) && !searching) toggle(node.key, false);
        else {
          const parent = nodes
            .slice(0, index)
            .reverse()
            .find((n) => n.level < node.level);
          if (parent) focusNode(parent.key);
        }
        break;
      case "Enter":
        if (event.shiftKey && node.table) onInsert(selectFrom(node.table));
        else if (node.insert) onInsert(node.insert);
        else if (node.expandable) toggle(node.key);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const columnOf = (key: string) => {
    const [table, column] = key.slice(2).split(".");
    return shown.find((t) => t.name === table)?.columns.find((c) => c.name === column);
  };

  return (
    <nav aria-label="Object explorer" className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex items-center justify-between border-b border-sf-divider px-3 py-2">
        <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Objects
        </h2>
      </div>
      <div className="border-b border-sf-divider p-2">
        <label className="relative block">
          <span className="sr-only">Search tables and columns</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search objects"
            className={`h-8 w-full rounded-md border border-input bg-background pr-2 pl-7 text-sm text-ink placeholder:text-muted-foreground ${focusRing}`}
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-auto py-1">
        {tables.length === 0 ? (
          <p className="px-3 py-2 text-sm text-muted-foreground">This revision has no tables.</p>
        ) : searching && shown.length === 0 ? (
          <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
            No tables or columns match “{query.trim()}”.
          </p>
        ) : null}
        <ul ref={tree} role="tree" aria-label={`Tables of ${schemaName}`} className="text-sm">
          {nodes.map((node) => {
            const column = node.level === 3 ? columnOf(node.key) : undefined;
            const open = node.expandable ? isOpen(node.key) : undefined;
            const Chevron = open ? ChevronDown : ChevronRight;
            return (
              <li
                key={node.key}
                data-key={node.key}
                role="treeitem"
                aria-level={node.level}
                aria-expanded={open}
                aria-selected={node.key === current}
                tabIndex={node.key === current ? 0 : -1}
                title={
                  node.table
                    ? `${node.label}: click to insert the name, double-click (Shift+Enter) to insert a SELECT`
                    : node.insert
                      ? `${node.label}: click (Enter) to insert`
                      : undefined
                }
                onFocus={() => setFocusKey(node.key)}
                onKeyDown={(event) => onKeyDown(event, node)}
                onClick={(event) => {
                  setFocusKey(node.key);
                  cancelPending();
                  const text = node.insert;
                  if (!text) {
                    if (node.expandable) toggle(node.key);
                  } else if (!node.table) onInsert(text);
                  else if (event.detail <= 1)
                    pendingClick.current = window.setTimeout(() => {
                      pendingClick.current = null;
                      onInsert(text);
                    }, 250);
                }}
                onDoubleClick={() => {
                  cancelPending();
                  if (node.table) onInsert(selectFrom(node.table));
                }}
                className={`flex h-7 cursor-pointer items-center gap-1.5 pr-2 select-none hover:bg-muted aria-selected:bg-muted ${focusRing} ${
                  node.level === 1 ? "pl-2" : node.level === 2 ? "pl-5" : "pl-12"
                }`}
              >
                {node.expandable ? (
                  // The keyboard expands with ArrowRight / ArrowLeft on the tree item itself.
                  <span
                    aria-hidden="true"
                    onClick={(event) => {
                      event.stopPropagation();
                      toggle(node.key);
                    }}
                    className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-sf-divider"
                  >
                    <Chevron className="size-3.5" />
                  </span>
                ) : null}
                {node.level === 1 ? (
                  <Database aria-hidden="true" className="size-4 shrink-0 text-sf-blue-text" />
                ) : node.level === 2 ? (
                  <Table2 aria-hidden="true" className="size-4 shrink-0 text-sf-teal-text" />
                ) : column ? (
                  <TypeIcon type={column.type} />
                ) : null}
                <span className="min-w-0 flex-1 truncate">{node.label}</span>
                {column?.primaryKey ? (
                  <KeyRound
                    role="img"
                    aria-label="Primary key"
                    className="size-3.5 shrink-0 text-sf-amber-text"
                  />
                ) : null}
                {column?.references ? (
                  <Link2
                    role="img"
                    aria-label={`Foreign key to ${column.references}`}
                    className="size-3.5 shrink-0 text-sf-blue-text"
                  />
                ) : null}
                {column ? (
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">
                    {column.type}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

function isOpenStatic(collapsed: Set<string>, searching: boolean, key: string) {
  return searching || !collapsed.has(key);
}
