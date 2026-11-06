/**
 * Schema canvas base (T032, FR-060, research R6).
 *
 * Nodes and edges are derived from the store (app/canvasSelectors.ts). React Flow's built-in
 * keyboard behaviour is switched off so every change goes through the command layer:
 * - `deleteKeyCode={null}`: Delete cannot remove nodes without the confirmation dialog (FR-013);
 * - `disableKeyboardA11y`: React Flow's arrow-key node moving would conflict with arrow-key focus
 *   navigation (US-6);
 * - `nodesFocusable` / `edgesFocusable` off: per-element tab stops would break the single-Tab-stop
 *   model; the focused table holds the only tab stop (roving tabindex, T095 adds navigation).
 * Connecting (T065): dragging handle-to-handle opens the Create Relationship form prefilled; the
 * edge is only created by that form. Dragging tables is enabled by US5 (T090).
 */
import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  type EdgeMouseHandler,
  type EdgeTypes,
  type NodeMouseHandler,
  type NodeTypes,
  type OnConnect,
  useReactFlow,
} from "@xyflow/react";
import {
  selectEdges,
  selectNodes,
  type RelationshipFlowEdge,
  type TableFlowNode,
} from "@/app/canvasSelectors";
import { useEditor, useEditorStoreApi } from "@/app/store";
import { uiStore, useUi } from "@/app/ui";
import { estimateTableSize } from "@/domain/layout/placement";
import { findTable } from "@/domain/model";
import { RelationshipEdge, RelationshipMarkers } from "./RelationshipEdge";
import { TableNode } from "./TableNode";

/** Canvas grid size in pixels; table positions snap to it (data-model.md Layout). */
export const GRID_SIZE = 16;

const NODE_TYPES: NodeTypes = { table: TableNode };
const EDGE_TYPES: EdgeTypes = { relationship: RelationshipEdge };

/**
 * React Flow's default screen-reader descriptions explain its own keyboard handling, which is
 * disabled here. Replace them with text that matches SchemaForge's keyboard model
 * (T095 extends this when arrow-key navigation between tables lands).
 */
const ARIA_LABELS = {
  "node.a11yDescription.default":
    "Table on the schema canvas. Press F6 to move between editor regions.",
  "node.a11yDescription.keyboardDisabled":
    "Table on the schema canvas. Press F6 to move between editor regions.",
  "edge.a11yDescription.default": "Relationship between two tables.",
};

function SchemaCanvasInner() {
  const store = useEditorStoreApi();
  const model = useEditor((s) => s.model);
  const selection = useEditor((s) => s.selection);
  const focusedTableId = useEditor((s) => s.focusedTableId);

  const nodes = selectNodes(model, selection, focusedTableId);
  const edges = selectEdges(model, selection);
  const hasTables = nodes.length > 0;

  const { x, y, zoomPercent } = model.layout.viewport;
  const defaultViewport = useMemo(() => ({ x, y, zoom: zoomPercent / 100 }), [x, y, zoomPercent]);

  // T077: defaultViewport is read only on mount, so after every load() (new model, opened file)
  // apply the loaded viewport through the React Flow instance.
  const loadId = useEditor((s) => s.loadId);
  const flowForViewport = useReactFlow();
  useEffect(() => {
    if (loadId === 0) return;
    const { x, y, zoomPercent } = store.getState().model.layout.viewport;
    void flowForViewport.setViewport({ x, y, zoom: zoomPercent / 100 }, { duration: 0 });
  }, [loadId, flowForViewport, store]);

  // Keep the focused table on screen (new tables, keyboard focus): pan without changing zoom when
  // it is not fully visible (US-1 #1, WCAG 2.4.11 Focus Not Obscured).
  const flow = useReactFlow();
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusedTableId) return;
    const { model: current } = store.getState();
    const table = findTable(current, focusedTableId);
    const position = current.layout.tables[focusedTableId];
    const element = container.current;
    if (!table || !position || !element) return;
    const size = estimateTableSize(table);
    const { x, y, zoom } = flow.getViewport();
    const left = position.x * zoom + x;
    const top = position.y * zoom + y;
    const visible =
      left >= 0 &&
      top >= 0 &&
      left + size.width * zoom <= element.clientWidth &&
      top + size.height * zoom <= element.clientHeight;
    if (!visible) {
      void flow.setCenter(position.x + size.width / 2, position.y + size.height / 2, {
        zoom,
        duration: 0,
      });
    }
  }, [focusedTableId, flow, store]);

  // Center a table on request, e.g. after activating a validation issue (FR-071). Keeps the zoom.
  const reveal = useUi((s) => s.reveal);
  useEffect(() => {
    if (!reveal) return;
    const { model: current } = store.getState();
    const table = findTable(current, reveal.tableId);
    const position = current.layout.tables[reveal.tableId];
    if (!table || !position) return;
    const size = estimateTableSize(table);
    void flow.setCenter(position.x + size.width / 2, position.y + size.height / 2, {
      zoom: flow.getViewport().zoom,
      duration: 0,
    });
  }, [reveal, flow, store]);

  const onNodeClick: NodeMouseHandler<TableFlowNode> = useCallback(
    (_event, node) => {
      store.getState().select({ kind: "table", id: node.id });
      store.getState().setFocusedTable(node.id);
    },
    [store],
  );

  const onEdgeClick: EdgeMouseHandler<RelationshipFlowEdge> = useCallback(
    (_event, edge) => store.getState().select({ kind: "foreignKey", id: edge.id }),
    [store],
  );

  const onConnect: OnConnect = useCallback((connection) => {
    uiStore.getState().openRelationship({
      childTableId: connection.source,
      parentTableId: connection.target,
    });
  }, []);

  return (
    <div
      ref={container}
      data-testid="schema-canvas"
      className="h-full w-full"
      // With no tables the canvas itself is the single tab stop; otherwise the focused table is.
      tabIndex={hasTables ? -1 : 0}
      data-region-focus={hasTables ? undefined : ""}
      aria-label={hasTables ? undefined : "Empty schema canvas. Use Modeling Tools to add a table."}
    >
      <RelationshipMarkers />
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        defaultViewport={defaultViewport}
        minZoom={0.1}
        maxZoom={4}
        snapToGrid
        snapGrid={[GRID_SIZE, GRID_SIZE]}
        onlyRenderVisibleElements
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        disableKeyboardA11y
        ariaLabelConfig={ARIA_LABELS}
        nodesFocusable={false}
        edgesFocusable={false}
        nodesDraggable={false}
        nodesConnectable
        elementsSelectable={false}
        onNodeClick={onNodeClick}
        onEdgeClick={onEdgeClick}
        onConnect={onConnect}
        onPaneClick={() => store.getState().select(null)}
      >
        <Background variant={BackgroundVariant.Dots} gap={GRID_SIZE} size={1.5} />
      </ReactFlow>
    </div>
  );
}

export function SchemaCanvas() {
  return (
    <ReactFlowProvider>
      <SchemaCanvasInner />
    </ReactFlowProvider>
  );
}
