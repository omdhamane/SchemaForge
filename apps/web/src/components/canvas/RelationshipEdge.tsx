/**
 * Relationship edge (T063, FR-050, FR-052, Edge Cases). Crow's-foot notation:
 * - child end (source): "many" fork for ONE_TO_MANY, single bar for ONE_TO_ONE;
 * - parent end (target): double bar when MANDATORY, circle + bar when OPTIONAL.
 * Self-references loop over the table; parallel edges between the same tables are offset.
 * The edge wrapper carries the readable description as its accessible name (set in canvasSelectors);
 * data-* attributes expose the derived cardinality. Hover or focus opens the canvas tooltip with
 * the relationship's details (feature 009); the group is focusable but not a Tab stop.
 */
import { memo } from "react";
import { BaseEdge, type EdgeProps } from "@xyflow/react";
import { useStore } from "zustand";
import { CANVAS_TOOLTIP_ID, canvasTooltipStore, isKeyboardFocus } from "@/app/canvasTooltip";
import type { RelationshipFlowEdge } from "@/app/canvasSelectors";
import { edgePath } from "@/domain/export/geometry";

export const MARKER_IDS = {
  many: "sf-marker-many",
  one: "sf-marker-one",
  mandatory: "sf-marker-mandatory",
  optional: "sf-marker-optional",
} as const;

/** SVG marker definitions; rendered once by the canvas. Colors come from token CSS variables. */
export function RelationshipMarkers() {
  const common = {
    markerWidth: 22,
    markerHeight: 22,
    refY: 11,
    orient: "auto-start-reverse",
    markerUnits: "userSpaceOnUse",
  } as const;
  const stroke = { fill: "none", stroke: "var(--color-ink)", strokeWidth: 1.5 } as const;
  return (
    <svg aria-hidden="true" className="absolute size-0 overflow-hidden">
      <defs>
        {/* Child end: crow's foot (many). Drawn pointing at the node, the line joins at x=0. */}
        <marker id={MARKER_IDS.many} viewBox="0 0 22 22" refX={20} {...common}>
          <path d="M0 11 L20 11 M8 11 L20 3 M8 11 L20 19" {...stroke} />
        </marker>
        <marker id={MARKER_IDS.one} viewBox="0 0 22 22" refX={20} {...common}>
          <path d="M0 11 L20 11 M14 3 L14 19" {...stroke} />
        </marker>
        {/* Parent end: exactly one (mandatory) or zero-or-one (optional). */}
        <marker id={MARKER_IDS.mandatory} viewBox="0 0 22 22" refX={20} {...common}>
          <path d="M0 11 L20 11 M10 3 L10 19 M15 3 L15 19" {...stroke} />
        </marker>
        <marker id={MARKER_IDS.optional} viewBox="0 0 22 22" refX={20} {...common}>
          <path d="M0 11 L5 11 M14 11 L20 11 M17 3 L17 19" {...stroke} />
          <circle cx={9.5} cy={11} r={4} {...stroke} fill="var(--color-canvas)" />
        </marker>
      </defs>
    </svg>
  );
}

function RelationshipEdgeComponent(props: EdgeProps<RelationshipFlowEdge>) {
  const { id, source, target, sourceX, sourceY, targetX, targetY, data } = props;
  const fkId = data?.fk.id;
  const tooltipOpen = useStore(
    canvasTooltipStore,
    (s) => s.target?.kind === "relationship" && s.target.id === fkId,
  );
  if (!data) return null;
  const tooltip = canvasTooltipStore.getState();
  // Shared with the diagram export (feature 008), so on-screen and exported paths are identical.
  const path = edgePath({
    source: { x: sourceX, y: sourceY },
    target: { x: targetX, y: targetY },
    selfReference: source === target,
    parallelIndex: data.parallelIndex,
    parallelCount: data.parallelCount,
  });

  const childMarker = data.cardinality === "ONE_TO_ONE" ? MARKER_IDS.one : MARKER_IDS.many;
  const parentMarker =
    data.parentOptionality === "MANDATORY" ? MARKER_IDS.mandatory : MARKER_IDS.optional;

  return (
    // The accessible name is on React Flow's edge wrapper (edge.ariaLabel); this group carries the
    // derived cardinality as data attributes, and opens the canvas tooltip (feature 009).
    <g
      tabIndex={-1}
      aria-describedby={tooltipOpen ? CANVAS_TOOLTIP_ID : undefined}
      onPointerEnter={(event) =>
        tooltip.hoverStart("relationship", data.fk.id, event.currentTarget)
      }
      onPointerLeave={() => tooltip.hoverEnd()}
      onFocus={(event) => {
        if (isKeyboardFocus(event.currentTarget)) {
          tooltip.focus("relationship", data.fk.id, event.currentTarget);
        }
      }}
      onBlur={(event) => tooltip.blur(event.currentTarget)}
      className="focus:outline-none"
      data-relationship=""
      data-fk-id={data.fk.id}
      data-cardinality={data.cardinality ?? "BROKEN"}
      data-optionality={data.parentOptionality ?? "BROKEN"}
    >
      <BaseEdge
        id={id}
        path={path}
        markerStart={`url(#${childMarker})`}
        markerEnd={`url(#${parentMarker})`}
        interactionWidth={16}
        style={{
          stroke: data.selected ? "var(--color-focus-ring)" : "var(--color-ink)",
          strokeWidth: data.selected ? 3 : 1.5,
          strokeDasharray: data.cardinality === null ? "4 4" : undefined,
        }}
      />
    </g>
  );
}

export const RelationshipEdge = memo(RelationshipEdgeComponent);
