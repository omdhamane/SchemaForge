/**
 * Relationship edge (T063, FR-050, FR-052, Edge Cases). Crow's-foot notation:
 * - child end (source): "many" fork for ONE_TO_MANY, single bar for ONE_TO_ONE;
 * - parent end (target): double bar when MANDATORY, circle + bar when OPTIONAL.
 * Self-references loop over the table; parallel edges between the same tables are offset.
 * The edge wrapper carries the readable description as its accessible name (set in canvasSelectors);
 * data-* attributes expose the derived cardinality.
 */
import { memo } from "react";
import { BaseEdge, getBezierPath, Position, type EdgeProps } from "@xyflow/react";
import type { RelationshipFlowEdge } from "@/app/canvasSelectors";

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

const PARALLEL_GAP = 18;

function RelationshipEdgeComponent(props: EdgeProps<RelationshipFlowEdge>) {
  const { id, source, target, sourceX, sourceY, targetX, targetY, data } = props;
  if (!data) return null;
  const offset = (data.parallelIndex - (data.parallelCount - 1) / 2) * PARALLEL_GAP;

  let path: string;
  if (source === target) {
    // Self-reference: loop from the right side, over the top, back into the left side.
    const lift = 90 + Math.abs(offset) * 2;
    path = `M ${sourceX} ${sourceY + offset} C ${sourceX + 90} ${sourceY - lift}, ${targetX - 90} ${targetY - lift}, ${targetX} ${targetY + offset}`;
  } else {
    [path] = getBezierPath({
      sourceX,
      sourceY: sourceY + offset,
      sourcePosition: Position.Right,
      targetX,
      targetY: targetY + offset,
      targetPosition: Position.Left,
    });
  }

  const childMarker = data.cardinality === "ONE_TO_ONE" ? MARKER_IDS.one : MARKER_IDS.many;
  const parentMarker =
    data.parentOptionality === "MANDATORY" ? MARKER_IDS.mandatory : MARKER_IDS.optional;

  return (
    // The accessible name is on React Flow's edge wrapper (edge.ariaLabel); this group carries the
    // derived cardinality as data attributes and a hover tooltip.
    <g
      data-relationship=""
      data-fk-id={data.fk.id}
      data-cardinality={data.cardinality ?? "BROKEN"}
      data-optionality={data.parentOptionality ?? "BROKEN"}
    >
      <title>{data.label}</title>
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
