/**
 * Canvas selectors (T032, research R6). React Flow nodes and edges are **derived** from the domain
 * model; React Flow is never the source of truth. Results are memoized on their inputs so an
 * unrelated store update does not re-create every node.
 */
import type { Edge, Node } from "@xyflow/react";
import type { Selection } from "./store";
import {
  deriveCardinality,
  relationshipLabel,
  type Cardinality,
  type Optionality,
} from "@/domain/cardinality";
import type { ForeignKey, Model, Table } from "@/domain/model";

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

export interface RelationshipEdgeData extends Record<string, unknown> {
  fk: ForeignKey;
  /** Accessible description, e.g. "orders.customer_id references customer.id, one-to-many, optional". */
  label: string;
  cardinality: Cardinality | null;
  parentOptionality: Optionality | null;
  /** Position among edges between the same two tables (for offsetting parallel edges). */
  parallelIndex: number;
  parallelCount: number;
  selected: boolean;
}

export type RelationshipFlowEdge = Edge<RelationshipEdgeData, "relationship">;

let lastEdges: { model: Model; selection: Selection | null; edges: RelationshipFlowEdge[] } | null =
  null;

/** One edge per foreign key, child → parent, with its derived cardinality (FR-050–FR-053). */
export function selectEdges(
  model: Model,
  selection: Selection | null = null,
): RelationshipFlowEdge[] {
  if (lastEdges?.model === model && lastEdges.selection === selection) return lastEdges.edges;
  const pairKey = (fk: ForeignKey) => [fk.childTableId, fk.parentTableId].sort().join("|");
  const groups = new Map<string, ForeignKey[]>();
  for (const fk of model.schema.foreignKeys) {
    groups.set(pairKey(fk), [...(groups.get(pairKey(fk)) ?? []), fk]);
  }
  const edges = model.schema.foreignKeys.map((fk): RelationshipFlowEdge => {
    const group = groups.get(pairKey(fk)) ?? [fk];
    const derived = deriveCardinality(model, fk);
    const label = relationshipLabel(model, fk);
    return {
      id: fk.id,
      type: "relationship",
      // React Flow's default wrapper label reads raw IDs ("Edge from tbl_… to tbl_…").
      ariaLabel: label,
      source: fk.childTableId,
      target: fk.parentTableId,
      data: {
        fk,
        label,
        cardinality: derived?.cardinality ?? null,
        parentOptionality: derived?.parentOptionality ?? null,
        parallelIndex: group.indexOf(fk),
        parallelCount: group.length,
        selected: selection?.kind === "foreignKey" && selection.id === fk.id,
      },
    };
  });
  lastEdges = { model, selection, edges };
  return edges;
}
