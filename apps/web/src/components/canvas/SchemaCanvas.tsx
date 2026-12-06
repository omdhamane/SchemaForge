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
 * edge is only created by that form.
 * Arranging (T090): dragging shows positions locally and commits one snapped `moveTable` on drag
 * stop; the viewport is committed (rounded, integer zoomPercent) on `onMoveEnd` only, never per
 * frame. The canvas registers a controller so commands can zoom, pan, fit, and auto-layout.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Table2 } from "lucide-react";
import { EmptyState } from "@/components/common/EmptyState";
import { canvasTooltipStore } from "@/app/canvasTooltip";
import { CanvasTooltip } from "./CanvasTooltip";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  type EdgeMouseHandler,
  type EdgeTypes,
  type NodeChange,
  type NodeMouseHandler,
  type NodeTypes,
  type OnConnect,
  type OnMove,
  type OnNodeDrag,
  type XYPosition,
  useReactFlow,
} from "@xyflow/react";
import {
  selectEdges,
  selectNodes,
  type RelationshipFlowEdge,
  type TableFlowNode,
} from "@/app/canvasSelectors";
import { setCanvasController } from "@/app/canvasController";
import { commandRegistry } from "@/app/commands";
import { applyAutoLayout, createWorkerLayoutClient } from "@/app/layoutClient";
import { useEditor, useEditorStoreApi } from "@/app/store";
import { uiStore, useUi } from "@/app/ui";
import { estimateTableSize, modelBounds } from "@/domain/layout/placement";
import { moveTable, setViewport } from "@/domain/commands/layoutCommands";
import { findTable } from "@/domain/model";
import { CanvasControls } from "./CanvasControls";
import { RelationshipEdge, RelationshipMarkers } from "./RelationshipEdge";
import { TableNode } from "./TableNode";

/** Canvas grid size in pixels; table positions snap to it (data-model.md Layout). */
export const GRID_SIZE = 16;

const NODE_TYPES: NodeTypes = { table: TableNode };
const EDGE_TYPES: EdgeTypes = { relationship: RelationshipEdge };

/**
 * React Flow's default screen-reader descriptions explain its own keyboard handling, which is
 * disabled here. Replace them with text that matches SchemaForge's keyboard model (T095).
 */
const TABLE_DESCRIPTION =
  "Table on the schema canvas. Arrow keys move between tables, Shift plus arrow keys move the table, F6 moves between editor regions.";
const ARIA_LABELS = {
  "node.a11yDescription.default": TABLE_DESCRIPTION,
  "node.a11yDescription.keyboardDisabled": TABLE_DESCRIPTION,
  "edge.a11yDescription.default": "Relationship between two tables.",
  "minimap.ariaLabel": "Overview of the schema canvas",
};

/** Screen pixels moved by one keyboard pan step (Ctrl/Cmd+Arrow). */
export const PAN_STEP = 96;

function SchemaCanvasInner() {
  const store = useEditorStoreApi();
  const model = useEditor((s) => s.model);
  const selection = useEditor((s) => s.selection);
  const focusedTableId = useEditor((s) => s.focusedTableId);

  const derivedNodes = selectNodes(model, selection, focusedTableId);

  // While a drag is in progress, show the dragged positions locally; the model changes only on
  // drag stop (one snapped moveTable per table), so a drag is one undoable-sized change.
  const [dragPositions, setDragPositions] = useState<Record<string, XYPosition>>({});
  // React Flow reads a controlled node's size from the node object; a new object without
  // `measured` is hidden until it is measured again, which would blur a focused table (T095).
  // Keep the last measured size of every table and pass it back on each node.
  const [measured, setMeasured] = useState<Record<string, { width: number; height: number }>>({});
  const nodes = useMemo(
    () =>
      derivedNodes.map((n) => {
        const dragged = dragPositions[n.id];
        const size = measured[n.id];
        if (!dragged && !size) return n;
        return {
          ...n,
          ...(dragged ? { position: dragged } : {}),
          ...(size ? { measured: size } : {}),
        };
      }),
    [derivedNodes, dragPositions, measured],
  );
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

  // Keep a table on screen (new tables, keyboard focus and movement): pan without changing zoom
  // when it is not fully visible (US-1 #1, WCAG 2.4.11 Focus Not Obscured).
  const flow = useReactFlow();
  const container = useRef<HTMLDivElement>(null);
  const ensureVisible = useCallback(
    (tableId: string) => {
      const { model: current } = store.getState();
      const table = findTable(current, tableId);
      const position = current.layout.tables[tableId];
      const element = container.current;
      if (!table || !position || !element) return;
      const size = flow.getNode(tableId)?.measured ?? estimateTableSize(table);
      const width = size.width ?? estimateTableSize(table).width;
      const height = size.height ?? estimateTableSize(table).height;
      const { x, y, zoom } = flow.getViewport();
      // Feature 006 (FR-042, WCAG 2.4.11): keep the table inside the canvas and clear of the zoom
      // controls, the minimap and the attribution (bottom corners). Pan as little as possible.
      const box = element.getBoundingClientRect();
      const margin = 8;
      const left = position.x * zoom + x;
      const top = position.y * zoom + y;
      const right = left + width * zoom;
      const bottom = top + height * zoom;
      const fitsX = right - left <= element.clientWidth - 2 * margin;
      const fitsY = bottom - top <= element.clientHeight - 2 * margin;
      const dx =
        !fitsX || left < margin
          ? margin - left
          : right > element.clientWidth - margin
            ? element.clientWidth - margin - right
            : 0;
      let dy =
        !fitsY || top < margin
          ? margin - top
          : bottom > element.clientHeight - margin
            ? element.clientHeight - margin - bottom
            : 0;
      // Then lift it above any overlay it would still be under.
      const overlays = element.querySelectorAll<HTMLElement>(
        ".react-flow__panel.bottom, .react-flow__minimap, .react-flow__attribution",
      );
      for (const overlay of overlays) {
        const rect = overlay.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const o = {
          left: rect.left - box.left,
          right: rect.right - box.left,
          top: rect.top - box.top,
        };
        const t = { left: left + dx, right: right + dx, top: top + dy, bottom: bottom + dy };
        const under = t.left < o.right && o.left < t.right && t.bottom > o.top - margin;
        if (under && fitsY && t.bottom - t.top <= o.top - 2 * margin) {
          dy += o.top - margin - t.bottom;
        }
      }
      if (dx !== 0 || dy !== 0) {
        void flow.setViewport({ x: x + dx, y: y + dy, zoom }, { duration: 0 });
      }
    },
    [flow, store],
  );
  // A table clicked with the pointer is already where the user sees it: don't pan for it.
  const clicked = useRef<string | null>(null);
  useEffect(() => {
    if (focusedTableId && clicked.current !== focusedTableId) ensureVisible(focusedTableId);
    clicked.current = null;
  }, [focusedTableId, ensureVisible]);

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

  const onNodesChange = useCallback((changes: NodeChange<TableFlowNode>[]) => {
    const moved: Record<string, XYPosition> = {};
    const sizes: Record<string, { width: number; height: number }> = {};
    for (const change of changes) {
      if (change.type === "position" && change.dragging && change.position) {
        moved[change.id] = change.position;
      } else if (change.type === "dimensions" && change.dimensions) {
        sizes[change.id] = { width: change.dimensions.width, height: change.dimensions.height };
      }
    }
    if (Object.keys(moved).length > 0) setDragPositions((d) => ({ ...d, ...moved }));
    if (Object.keys(sizes).length > 0) {
      setMeasured((current) => {
        const changed = Object.entries(sizes).some(
          ([id, size]) => current[id]?.width !== size.width || current[id]?.height !== size.height,
        );
        return changed ? { ...current, ...sizes } : current;
      });
    }
  }, []);

  const onNodeDragStop: OnNodeDrag<TableFlowNode> = useCallback(
    (_event, _node, dragged) => {
      // Several tables dragged together are one undo step (FR-012).
      const { dispatch, transaction } = store.getState();
      const move = () => {
        for (const n of dragged) dispatch(moveTable(n.id, n.position));
      };
      if (dragged.length > 1) transaction(`move ${dragged.length} tables`, move);
      else move();
      setDragPositions({});
    },
    [store],
  );

  // FR-087: commit the view once the movement ends; view-only, so it never makes the model dirty.
  const commitViewport = useCallback(
    (vp: { x: number; y: number; zoom: number }) =>
      store.getState().dispatch(setViewport({ x: vp.x, y: vp.y, zoomPercent: vp.zoom * 100 })),
    [store],
  );
  const onMoveEnd: OnMove = useCallback((_event, vp) => commitViewport(vp), [commitViewport]);

  // The canvas is a single Tab stop (ui-commands.md): React Flow's attribution link would be a
  // second one, so take it out of the Tab order. Zoom controls do the same (CanvasControls).
  // Feature 006 (FR-040, WCAG 2.5.8): the link keeps the attribution but gets a 24 × 24 px target.
  useEffect(() => {
    const link = container.current?.querySelector<HTMLElement>(".react-flow__attribution a");
    link?.setAttribute("tabindex", "-1");
    link?.classList.add(
      "inline-flex",
      "min-h-6",
      "min-w-6",
      "items-center",
      "justify-center",
      "px-1",
    );
  });

  // Controller for registered commands and Modeling Tools (T091).
  const layoutClient = useMemo(() => createWorkerLayoutClient(), []);
  useEffect(() => () => layoutClient.dispose(), [layoutClient]);
  useEffect(() => {
    const settle = () => commitViewport(flow.getViewport());
    const measuredSizes = () =>
      new Map(
        flow
          .getNodes()
          .filter((n) => n.measured?.width && n.measured?.height)
          .map((n) => [n.id, { width: n.measured!.width!, height: n.measured!.height! }] as const),
      );
    // React Flow's fitView only counts measured nodes, and off-screen tables are never rendered
    // (onlyRenderVisibleElements), so fit to the bounds of every table in the model instead.
    const fitAll = () => {
      const bounds = modelBounds(store.getState().model, measuredSizes());
      if (bounds) void flow.fitBounds(bounds, { padding: 0.1, duration: 0 }).then(settle);
    };
    setCanvasController({
      zoomIn: () => void flow.zoomIn({ duration: 0 }).then(settle),
      zoomOut: () => void flow.zoomOut({ duration: 0 }).then(settle),
      zoomReset: () => void flow.zoomTo(1, { duration: 0 }).then(settle),
      fitView: fitAll,
      panBy: (dx, dy) => {
        const vp = flow.getViewport();
        void flow
          .setViewport({ x: vp.x + dx, y: vp.y + dy, zoom: vp.zoom }, { duration: 0 })
          .then(settle);
      },
      focusTable: (tableId) => {
        ensureVisible(tableId);
        // Off-screen tables are not rendered until the pan lands; retry for a few frames.
        let attempts = 0;
        const focusNode = () => {
          const node = container.current?.querySelector<HTMLElement>(
            `[data-table-id="${tableId}"]`,
          );
          if (node) node.focus({ preventScroll: true });
          else if (attempts++ < 5) requestAnimationFrame(focusNode);
        };
        focusNode();
      },
      autoLayout: async () => {
        // Fold tall layers to the canvas's shape so Fit view can show every table (ADR-0003).
        const element = container.current;
        const aspectRatio =
          element && element.clientWidth > 0 && element.clientHeight > 0
            ? element.clientWidth / element.clientHeight
            : undefined;
        const outcome = await applyAutoLayout(store, layoutClient, measuredSizes(), {
          aspectRatio,
        });
        if (outcome === "applied") requestAnimationFrame(fitAll);
      },
    });
    return () => setCanvasController(null);
  }, [flow, store, layoutClient, commitViewport, ensureVisible]);

  const onNodeClick: NodeMouseHandler<TableFlowNode> = useCallback(
    (_event, node) => {
      // (Only when focus changes; otherwise the effect doesn't run and the mark would linger.)
      clicked.current = store.getState().focusedTableId === node.id ? null : node.id;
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
      className="relative h-full w-full"
      // With no tables the canvas itself is the single tab stop; otherwise the focused table is.
      tabIndex={hasTables ? -1 : 0}
      data-region-focus={hasTables ? undefined : ""}
      aria-label={hasTables ? undefined : "Empty schema canvas. Use Modeling Tools to add a table."}
      // A press anywhere on the canvas closes the tooltip (drag start, click; feature 009).
      onPointerDownCapture={() => canvasTooltipStore.getState().close()}
    >
      <RelationshipMarkers />
      <CanvasTooltip />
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
        nodesDraggable
        nodesConnectable
        elementsSelectable={false}
        onNodesChange={onNodesChange}
        onNodeDragStart={() => canvasTooltipStore.getState().setSuppressed(true)}
        onNodeDragStop={(...args) => {
          canvasTooltipStore.getState().setSuppressed(false);
          onNodeDragStop(...args);
        }}
        onConnectStart={() => canvasTooltipStore.getState().setSuppressed(true)}
        onConnectEnd={() => canvasTooltipStore.getState().setSuppressed(false)}
        onMoveStart={() => canvasTooltipStore.getState().close()}
        onMoveEnd={onMoveEnd}
        onNodeClick={onNodeClick}
        onEdgeClick={onEdgeClick}
        onConnect={onConnect}
        onPaneClick={() => store.getState().select(null)}
      >
        <Background variant={BackgroundVariant.Dots} gap={GRID_SIZE} size={1.5} />
        <CanvasControls />
      </ReactFlow>
      {hasTables ? null : (
        // Visible empty state (feature 006, FR-007); the canvas keeps its own accessible name.
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <EmptyState
            className="pointer-events-auto max-w-sm shadow-card"
            icon={<Table2 className="size-6" />}
            heading="Start your schema"
            headingLevel={2}
            actions={[
              { label: "Add table", onClick: () => commandRegistry.run("table.create") },
              { label: "Open a file", onClick: () => commandRegistry.run("model.open") },
            ]}
          >
            Add a table from Modeling Tools, press T on the canvas, or open a file.
          </EmptyState>
        </div>
      )}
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
