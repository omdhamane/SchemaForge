/**
 * Diagram scene (feature 008; FR-010 – FR-016, FR-031; data-model "Scene"). Turns the model, its
 * layout and the canvas geometry into a format-independent drawing that the SVG and PNG
 * renderers paint the same way. Pure: text widths come from an injected measurer.
 *
 * The scene holds only what is drawn: no model ID, no comment, no hidden text. Names that don't
 * fit are cut like CSS `text-overflow: ellipsis`, so the file has just the visible part (FR-031).
 */
import { deriveCardinality } from "../cardinality";
import { formatDataType } from "../dataTypes";
import type { ForeignKey, Model, Table } from "../model";
import {
  CARD,
  cubicBounds,
  cubicPoints,
  edgePath,
  handlePoints,
  MARKER_BOX,
  rowTop,
  tableSize,
  type MarkerKind,
} from "./geometry";

/** The canvas's fonts (CSS shorthand), as the table cards use them. */
export const FONTS = {
  header: '600 14px "Geist Variable", sans-serif',
  name: '12px "Geist Variable", sans-serif',
  nameKey: '600 12px "Geist Variable", sans-serif',
  type: '12px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
  keyBadge: '600 12px "Geist Variable", sans-serif',
  flagBadge: '500 12px "Geist Variable", sans-serif',
  empty: '12px "Geist Variable", sans-serif',
} as const;

export type FontKey = keyof typeof FONTS;

/** Width of `text` in `font`, in CSS pixels (canvas units at zoom 1). */
export type Measure = (text: string, font: FontKey) => number;

/** The design tokens the cards use (FR-013). */
export interface SceneColors {
  surface: string;
  cardBorder: string;
  header: string;
  headerText: string;
  ink: string;
  mutedText: string;
  divider: string;
  amber: string;
  amberText: string;
  flagFill: string;
  /** Fill of the optional marker's circle. */
  markerFill: string;
}

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ScenePrimitive =
  | {
      kind: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      /** Corner radii: one value, or [top, bottom] for a header with square bottom corners. */
      radius: number | [number, number];
      fill: string;
      fillOpacity?: number;
      stroke?: string;
    }
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number; stroke: string }
  | {
      kind: "text";
      x: number;
      /** Vertical center of the line box. */
      y: number;
      text: string;
      font: FontKey;
      fill: string;
    }
  | { kind: "icon"; icon: "key"; x: number; y: number; size: number; stroke: string };

export interface SceneTable {
  box: Area;
  primitives: ScenePrimitive[];
}

export interface SceneEdge {
  path: string;
  start: Extract<MarkerKind, "many" | "one">;
  end: Extract<MarkerKind, "mandatory" | "optional">;
  /** The cardinality can't be derived (a broken reference): dashed, as on the canvas. */
  dashed: boolean;
  stroke: string;
}

export interface Scene {
  area: Area;
  /** Output size at scale 1 (whole diagram: the area; current view: the canvas's size). */
  pixelSize: { width: number; height: number };
  title: string;
  colors: SceneColors;
  edges: SceneEdge[];
  tables: SceneTable[];
}

export type SceneArea =
  | { kind: "whole" }
  | {
      kind: "view";
      /** React Flow's viewport: screen = model × zoom + (x, y). */
      viewport: { x: number; y: number; zoom: number };
      canvasSize: { width: number; height: number };
    };

export interface SceneInput {
  model: Model;
  area: SceneArea;
  title: string;
  colors: SceneColors;
  measure: Measure;
}

/** Margin around the whole diagram (FR-015). */
export const MARGIN = 32;
const ELLIPSIS = "…";

/**
 * The longest prefix of `text` (by code point, never splitting a surrogate pair) that fits in
 * `maxWidth` with an ellipsis; `text` itself when it fits (CSS `text-overflow: ellipsis`).
 */
export function truncate(text: string, maxWidth: number, font: FontKey, measure: Measure): string {
  if (measure(text, font) <= maxWidth) return text;
  const points = [...text];
  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (measure(points.slice(0, mid).join("") + ELLIPSIS, font) <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return points.slice(0, low).join("") + ELLIPSIS;
}

const intersects = (a: Area, b: Area) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function badgeWidth(label: string, font: FontKey, measure: Measure) {
  return 2 * CARD.badgePaddingX + measure(label, font);
}

/** The card of one table at `x, y`: header, rows (icon, name, type, badges, dividers). */
function tableCard(
  table: Table,
  fkColumns: ReadonlySet<string>,
  x: number,
  y: number,
  colors: SceneColors,
  measure: Measure,
): SceneTable {
  const size = tableSize(table.columns.length);
  const inner = x + CARD.border;
  const primitives: ScenePrimitive[] = [
    {
      kind: "rect",
      x: x + CARD.border / 2,
      y: y + CARD.border / 2,
      width: size.width - CARD.border,
      height: size.height - CARD.border,
      radius: CARD.radius,
      fill: colors.surface,
      stroke: colors.cardBorder,
    },
    {
      kind: "rect",
      x: inner,
      y: y + CARD.border,
      width: size.width - 2 * CARD.border,
      height: CARD.headerHeight,
      radius: [CARD.radius, 0],
      fill: colors.header,
    },
  ];
  const headerWidth = size.width - 2 * CARD.border - CARD.headerMenu - 2 * CARD.paddingX;
  primitives.push({
    kind: "text",
    x: inner + CARD.paddingX,
    y: y + CARD.border + CARD.headerHeight / 2,
    text: truncate(table.name || "(unnamed)", headerWidth, "header", measure),
    font: "header",
    fill: colors.headerText,
  });

  if (table.columns.length === 0) {
    primitives.push({
      kind: "text",
      x: inner + CARD.paddingX,
      y: y + rowTop(0) + CARD.emptyHeight / 2,
      text: "No columns",
      font: "empty",
      fill: colors.mutedText,
    });
  }

  const pk = new Set(table.primaryKey?.columnIds ?? []);
  const rowContent = size.width - 2 * CARD.border - 2 * CARD.paddingX;
  table.columns.forEach((column, index) => {
    const top = y + rowTop(index);
    const middle = top + CARD.rowHeight / 2;
    const inPk = pk.has(column.id);
    const type = formatDataType(column);
    const badges: Array<{ label: string; font: FontKey; key: boolean }> = [];
    if (inPk) badges.push({ label: "PK", font: "keyBadge", key: true });
    if (fkColumns.has(column.id)) badges.push({ label: "FK", font: "keyBadge", key: true });
    if (!column.nullable) badges.push({ label: "NN", font: "flagBadge", key: false });
    if (column.identity) badges.push({ label: "ID", font: "flagBadge", key: false });
    const badgeWidths = badges.map((b) => badgeWidth(b.label, b.font, measure));
    const badgesWidth =
      badgeWidths.reduce((sum, w) => sum + w, 0) + Math.max(0, badges.length - 1) * CARD.badgeGap;
    const typeWidth = measure(type, "type");
    // icon slot, name (flex-1), type, badge group: three gaps between four flex items.
    const nameWidth = Math.max(
      0,
      rowContent - CARD.iconSlot - 3 * CARD.gap - typeWidth - badgesWidth,
    );
    const left = inner + CARD.paddingX;
    if (inPk) {
      primitives.push({
        kind: "icon",
        icon: "key",
        x: left + (CARD.iconSlot - CARD.iconSize) / 2,
        y: middle - CARD.iconSize / 2,
        size: CARD.iconSize,
        stroke: colors.amberText,
      });
    }
    const nameX = left + CARD.iconSlot + CARD.gap;
    const nameFont: FontKey = inPk ? "nameKey" : "name";
    const name = truncate(column.name || "(unnamed)", nameWidth, nameFont, measure);
    if (name !== "") {
      primitives.push({
        kind: "text",
        x: nameX,
        y: middle,
        text: name,
        font: nameFont,
        fill: colors.ink,
      });
    }
    const typeX = nameX + nameWidth + CARD.gap;
    primitives.push({
      kind: "text",
      x: typeX,
      y: middle,
      text: type,
      font: "type",
      fill: colors.mutedText,
    });
    let badgeX = typeX + typeWidth + CARD.gap;
    badges.forEach((badge, i) => {
      const width = badgeWidths[i]!;
      primitives.push({
        kind: "rect",
        x: badgeX,
        y: middle - CARD.badgeHeight / 2,
        width,
        height: CARD.badgeHeight,
        radius: CARD.badgeRadius,
        fill: badge.key ? colors.amber : colors.flagFill,
        ...(badge.key ? { fillOpacity: 0.15 } : {}),
      });
      primitives.push({
        kind: "text",
        x: badgeX + CARD.badgePaddingX,
        y: middle,
        text: badge.label,
        font: badge.font,
        fill: badge.key ? colors.amberText : colors.ink,
      });
      badgeX += width + CARD.badgeGap;
    });
    if (index < table.columns.length - 1) {
      const lineY = top + CARD.rowHeight + CARD.divider / 2;
      primitives.push({
        kind: "line",
        x1: inner,
        y1: lineY,
        x2: x + size.width - CARD.border,
        y2: lineY,
        stroke: colors.divider,
      });
    }
  });
  return { box: { x, y, ...size }, primitives };
}

/** Builds the drawing for the chosen area (FR-015, FR-016). */
export function buildScene({ model, area, title, colors, measure }: SceneInput): Scene {
  const tables = model.schema.tables;
  const position = (t: Table) => model.layout.tables[t.id] ?? { x: 0, y: 0 };
  const byId = new Map(tables.map((t) => [t.id, t]));

  // Parallel relationships between the same two tables, as the canvas groups them.
  const pairKey = (fk: ForeignKey) => [fk.childTableId, fk.parentTableId].sort().join("|");
  const groups = new Map<string, ForeignKey[]>();
  for (const fk of model.schema.foreignKeys) {
    groups.set(pairKey(fk), [...(groups.get(pairKey(fk)) ?? []), fk]);
  }

  const edges: Array<SceneEdge & { bounds: Area }> = [];
  for (const fk of model.schema.foreignKeys) {
    const child = byId.get(fk.childTableId);
    const parent = byId.get(fk.parentTableId);
    // The canvas draws no edge to or from a missing table.
    if (!child || !parent) continue;
    const group = groups.get(pairKey(fk)) ?? [fk];
    const path = edgePath({
      source: handlePoints(position(child), tableSize(child.columns.length)).source,
      target: handlePoints(position(parent), tableSize(parent.columns.length)).target,
      selfReference: child.id === parent.id,
      parallelIndex: group.indexOf(fk),
      parallelCount: group.length,
    });
    const derived = deriveCardinality(model, fk);
    const b = cubicBounds(cubicPoints(path));
    const pad = MARKER_BOX.size;
    edges.push({
      path,
      start: derived?.cardinality === "ONE_TO_ONE" ? "one" : "many",
      end: derived?.parentOptionality === "MANDATORY" ? "mandatory" : "optional",
      dashed: derived === undefined,
      stroke: colors.ink,
      bounds: {
        x: b.minX - pad,
        y: b.minY - pad,
        width: b.maxX - b.minX + 2 * pad,
        height: b.maxY - b.minY + 2 * pad,
      },
    });
  }

  const fkColumns = (table: Table) =>
    new Set(
      model.schema.foreignKeys
        .filter((f) => f.childTableId === table.id)
        .flatMap((f) => f.childColumnIds),
    );
  const cards = tables.map((t) => {
    const p = position(t);
    return tableCard(t, fkColumns(t), p.x, p.y, colors, measure);
  });

  let sceneArea: Area;
  let pixelSize: { width: number; height: number };
  if (area.kind === "whole") {
    const boxes = [...cards.map((c) => c.box), ...edges.map((e) => e.bounds)];
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.width));
    const maxY = Math.max(...boxes.map((b) => b.y + b.height));
    sceneArea =
      boxes.length === 0
        ? { x: 0, y: 0, width: 2 * MARGIN, height: 2 * MARGIN }
        : {
            x: Math.floor(minX - MARGIN),
            y: Math.floor(minY - MARGIN),
            width: Math.ceil(maxX + MARGIN) - Math.floor(minX - MARGIN),
            height: Math.ceil(maxY + MARGIN) - Math.floor(minY - MARGIN),
          };
    pixelSize = { width: sceneArea.width, height: sceneArea.height };
  } else {
    const { viewport, canvasSize } = area;
    sceneArea = {
      x: (0 - viewport.x) / viewport.zoom,
      y: (0 - viewport.y) / viewport.zoom,
      width: canvasSize.width / viewport.zoom,
      height: canvasSize.height / viewport.zoom,
    };
    pixelSize = { width: canvasSize.width, height: canvasSize.height };
  }

  const visible = area.kind === "whole" ? () => true : (box: Area) => intersects(box, sceneArea);
  return {
    area: sceneArea,
    pixelSize,
    title,
    colors,
    edges: edges.filter((e) => visible(e.bounds)).map(({ bounds: _bounds, ...edge }) => edge),
    tables: cards.filter((c) => visible(c.box)),
  };
}

/** Key icon (lucide "key-round", 24 × 24 viewBox, stroke 2, round caps), drawn at `size`. */
export const KEY_ICON = {
  viewBox: 24,
  strokeWidth: 2,
  path: "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
  dot: { cx: 16.5, cy: 7.5, r: 0.5 },
} as const;
