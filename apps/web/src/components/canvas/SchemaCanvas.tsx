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
 * Dragging and connecting are enabled by their stories (T090, T065).
 */
import { useCallback, useMemo } from "react";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  type NodeMouseHandler,
  type NodeTypes,
} from "@xyflow/react";
import { selectEdges, selectNodes, type TableFlowNode } from "@/app/canvasSelectors";
import { useEditor, useEditorStoreApi } from "@/app/store";
import { TableNode } from "./TableNode";

/** Canvas grid size in pixels; table positions snap to it (data-model.md Layout). */
export const GRID_SIZE = 16;

const NODE_TYPES: NodeTypes = { table: TableNode };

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
  const edges = selectEdges(model);
  const hasTables = nodes.length > 0;

  const { x, y, zoomPercent } = model.layout.viewport;
  const defaultViewport = useMemo(() => ({ x, y, zoom: zoomPercent / 100 }), [x, y, zoomPercent]);

  const onNodeClick: NodeMouseHandler<TableFlowNode> = useCallback(
    (_event, node) => {
      store.getState().select({ kind: "table", id: node.id });
      store.getState().setFocusedTable(node.id);
    },
    [store],
  );

  return (
    <div
      data-testid="schema-canvas"
      className="h-full w-full"
      // With no tables the canvas itself is the single tab stop; otherwise the focused table is.
      tabIndex={hasTables ? -1 : 0}
      data-region-focus={hasTables ? undefined : ""}
      aria-label={hasTables ? undefined : "Empty schema canvas. Use Modeling Tools to add a table."}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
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
        nodesConnectable={false}
        elementsSelectable={false}
        onNodeClick={onNodeClick}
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
