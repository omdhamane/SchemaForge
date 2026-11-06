/**
 * Canvas selectors (T032, research R6). React Flow nodes and edges are **derived** from the domain
 * model; React Flow is never the source of truth. Results are memoized on their inputs so an
 * unrelated store update does not re-create every node.
 */
import type { Edge, Node } from "@xyflow/react";
import type { Selection } from "./store";
import type { Model, Table } from "@/domain/model";

export interface TableNodeData extends Record<string, unknown> {
  table: Table;
  /** Accessible name, e.g. "Table customer, 4 columns, primary key id". */
  label: string;
  /** True for the single table that holds the canvas's roving tab stop. */
  tabStop: boolean;
  selected: boolean;
}

export type TableFlowNode = Node<TableNodeData, "table">;

/** Accessible name for a table node (ui-commands.md, FR-091). */
export function tableAccessibleName(table: Table): string {
  const count = table.columns.length;
  const columns = `${count} column${count === 1 ? "" : "s"}`;
  const pkNames = (table.primaryKey?.columnIds ?? [])
    .map((id) => table.columns.find((column) => column.id === id)?.name)
    .filter((name): name is string => Boolean(name));
  const pk = pkNames.length > 0 ? `primary key ${pkNames.join(", ")}` : "no primary key";
  return `Table ${table.name || "(unnamed)"}, ${columns}, ${pk}`;
}

const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Stable focus order: by lowercase name (case-insensitive, like every name rule in
 * contracts/naming.md), then exact name, then ID — so `address`, `customer`, `Order`.
 */
export function tablesInFocusOrder(model: Model): Table[] {
  return [...model.schema.tables].sort(
    (a, b) =>
      compareCodeUnits(a.name.toLowerCase(), b.name.toLowerCase()) ||
      compareCodeUnits(a.name, b.name) ||
      compareCodeUnits(a.id, b.id),
  );
}

/** The table that holds the roving tab stop: the focused table if it exists, else the first. */
export function tabStopTableId(model: Model, focusedTableId: string | null): string | null {
  if (focusedTableId && model.schema.tables.some((t) => t.id === focusedTableId)) {
    return focusedTableId;
  }
  return tablesInFocusOrder(model)[0]?.id ?? null;
}

let lastNodes: {
  model: Model;
  selection: Selection | null;
  focused: string | null;
  nodes: TableFlowNode[];
} | null = null;

export function selectNodes(
  model: Model,
  selection: Selection | null,
  focusedTableId: string | null,
): TableFlowNode[] {
  if (
    lastNodes &&
    lastNodes.model === model &&
    lastNodes.selection === selection &&
    lastNodes.focused === focusedTableId
  ) {
    return lastNodes.nodes;
  }
  const tabStop = tabStopTableId(model, focusedTableId);
  const nodes = model.schema.tables.map((table): TableFlowNode => ({
    id: table.id,
    type: "table",
    position: model.layout.tables[table.id] ?? { x: 0, y: 0 },
    data: {
      table,
      label: tableAccessibleName(table),
      tabStop: table.id === tabStop,
      selected: selection?.kind === "table" && selection.id === table.id,
    },
  }));
  lastNodes = { model, selection, focused: focusedTableId, nodes };
  return nodes;
}

let lastEdges: { model: Model; edges: Edge[] } | null = null;

export function selectEdges(model: Model): Edge[] {
  if (lastEdges?.model === model) return lastEdges.edges;
  const edges = model.schema.foreignKeys.map((fk): Edge => ({
    id: fk.id,
    source: fk.childTableId,
    target: fk.parentTableId,
  }));
  lastEdges = { model, edges };
  return edges;
}
