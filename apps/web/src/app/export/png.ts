/**
 * Scene → PNG with Canvas 2D (feature 008; FR-021, research R2). Drawn directly, not through an
 * SVG image: the page's bundled font is used, and no `blob:` or external image is loaded, so the
 * CSP stays as it is. Edges and markers use the same path data and shapes as the SVG.
 */
import {
  CARD,
  cubicPoints,
  MARKERS,
  MARKER_BOX,
  type MarkerKind,
  type Point,
} from "@/domain/export/geometry";
import { pngSize } from "@/domain/export/pngLimits";
import { FONTS, KEY_ICON, type Scene, type ScenePrimitive } from "@/domain/export/scene";

export interface PngOptions {
  scale: 1 | 2;
  background: "white" | "transparent";
}

function drawMarker(
  ctx: CanvasRenderingContext2D,
  kind: MarkerKind,
  at: Point,
  angle: number,
  stroke: string,
  fill: string,
) {
  const marker = MARKERS[kind];
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate(angle);
  ctx.translate(-MARKER_BOX.refX, -MARKER_BOX.refY);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = stroke;
  for (const d of marker.paths) ctx.stroke(new Path2D(d));
  if (marker.circle) {
    ctx.beginPath();
    ctx.arc(marker.circle.cx, marker.circle.cy, marker.circle.r, 0, 2 * Math.PI);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number | [number, number],
) {
  const [top, bottom] = Array.isArray(radius) ? radius : [radius, radius];
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, [top, top, bottom, bottom]);
}

function drawPrimitive(ctx: CanvasRenderingContext2D, p: ScenePrimitive) {
  switch (p.kind) {
    case "rect":
      roundedRect(ctx, p.x, p.y, p.width, p.height, p.radius);
      ctx.globalAlpha = p.fillOpacity ?? 1;
      ctx.fillStyle = p.fill;
      ctx.fill();
      ctx.globalAlpha = 1;
      if (p.stroke) {
        ctx.lineWidth = CARD.border;
        ctx.strokeStyle = p.stroke;
        ctx.stroke();
      }
      return;
    case "line":
      ctx.beginPath();
      ctx.moveTo(p.x1, p.y1);
      ctx.lineTo(p.x2, p.y2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = p.stroke;
      ctx.stroke();
      return;
    case "text":
      ctx.font = FONTS[p.font];
      ctx.fillStyle = p.fill;
      ctx.textBaseline = "middle";
      ctx.fillText(p.text, p.x, p.y);
      return;
    case "icon": {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(p.size / KEY_ICON.viewBox, p.size / KEY_ICON.viewBox);
      ctx.lineWidth = KEY_ICON.strokeWidth;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = p.stroke;
      ctx.stroke(new Path2D(KEY_ICON.path));
      ctx.beginPath();
      ctx.arc(KEY_ICON.dot.cx, KEY_ICON.dot.cy, KEY_ICON.dot.r, 0, 2 * Math.PI);
      ctx.fillStyle = p.stroke;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }
}

/** Draws `scene` into a new canvas and encodes it as PNG. The caller checks the size limits. */
export async function renderPng(
  scene: Scene,
  { scale, background }: PngOptions,
  doc: Document = document,
): Promise<Blob> {
  const size = pngSize(scene.pixelSize, scale);
  const canvas = doc.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D isn't available");
  if (background === "white") {
    ctx.fillStyle = scene.colors.surface;
    ctx.fillRect(0, 0, size.width, size.height);
  }
  const k = (scene.pixelSize.width / scene.area.width) * scale;
  ctx.scale(k, k);
  ctx.translate(-scene.area.x, -scene.area.y);

  for (const edge of scene.edges) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = edge.stroke;
    ctx.setLineDash(edge.dashed ? [4, 4] : []);
    ctx.stroke(new Path2D(edge.path));
    ctx.setLineDash([]);
    const [p0, p1, p2, p3] = cubicPoints(edge.path);
    // orient="auto-start-reverse": both markers point into their table.
    drawMarker(
      ctx,
      edge.start,
      p0,
      Math.atan2(p0.y - p1.y, p0.x - p1.x),
      edge.stroke,
      scene.colors.markerFill,
    );
    drawMarker(
      ctx,
      edge.end,
      p3,
      Math.atan2(p3.y - p2.y, p3.x - p2.x),
      edge.stroke,
      scene.colors.markerFill,
    );
  }
  for (const table of scene.tables) for (const p of table.primitives) drawPrimitive(ctx, p);

  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("The PNG couldn't be encoded"))),
      "image/png",
    ),
  );
}
