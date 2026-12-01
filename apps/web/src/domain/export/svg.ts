/**
 * Scene → standalone SVG 1.1 (feature 008; FR-020, FR-031, FR-032, FR-042; contracts/export-ui.md
 * §4, research R5). Only shapes, paths and text from a fixed element and attribute set: no
 * `style`, `class`, `foreignObject`, `image`, `use`, links, scripts or comments. Every text is
 * escaped, so no name can close an element or add markup.
 */
import { CARD, MARKERS, MARKER_BOX, type MarkerKind } from "./geometry";
import { FONTS, KEY_ICON, type FontKey, type Scene, type ScenePrimitive } from "./scene";

/** Font families written into the file: the app's font first, then generic fallbacks. */
const FAMILY = {
  sans: '"Geist Variable", Geist, ui-sans-serif, system-ui, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
} as const;

function fontAttributes(font: FontKey): string {
  const shorthand = FONTS[font];
  const weight = /^(\d{3}) /.exec(shorthand)?.[1];
  const family = font === "type" ? FAMILY.mono : FAMILY.sans;
  const size = /(\d+)px/.exec(shorthand)?.[1] ?? "12";
  return `font-family="${attr(family)}" font-size="${size}"${weight ? ` font-weight="${weight}"` : ""}`;
}

/**
 * Characters XML 1.0 doesn't allow (C0 controls other than tab, LF and CR; U+FFFE, U+FFFF; lone
 * surrogates) are dropped; `& < > " '` are escaped.
 */
export function escapeXml(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    const allowed =
      code === 0x9 ||
      code === 0xa ||
      code === 0xd ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      code >= 0x10000;
    if (!allowed) continue;
    out +=
      ch === "&"
        ? "&amp;"
        : ch === "<"
          ? "&lt;"
          : ch === ">"
            ? "&gt;"
            : ch === '"'
              ? "&quot;"
              : ch === "'"
                ? "&apos;"
                : ch;
  }
  return out;
}

const attr = escapeXml;
/** Numbers without float noise (at most 3 decimals). */
const num = (n: number) => String(Math.round(n * 1000) / 1000);

const markerId = (kind: MarkerKind) => `m-${kind}`;

function markerDefs(fill: string, stroke: string): string {
  return (Object.keys(MARKERS) as MarkerKind[])
    .map((kind) => {
      const marker = MARKERS[kind];
      const shapes = [
        ...marker.paths.map(
          (d) => `<path d="${d}" fill="none" stroke="${attr(stroke)}" stroke-width="1.5"/>`,
        ),
        ...(marker.circle
          ? [
              `<circle cx="${marker.circle.cx}" cy="${marker.circle.cy}" r="${marker.circle.r}" fill="${attr(fill)}" stroke="${attr(stroke)}" stroke-width="1.5"/>`,
            ]
          : []),
      ].join("");
      return `<marker id="${markerId(kind)}" viewBox="0 0 ${MARKER_BOX.size} ${MARKER_BOX.size}" refX="${MARKER_BOX.refX}" refY="${MARKER_BOX.refY}" markerWidth="${MARKER_BOX.size}" markerHeight="${MARKER_BOX.size}" markerUnits="userSpaceOnUse" orient="auto-start-reverse">${shapes}</marker>`;
    })
    .join("");
}

/** A rect with the top corners rounded by `top` and the bottom ones by `bottom`, as a path. */
function roundedPath(x: number, y: number, w: number, h: number, top: number, bottom: number) {
  return [
    `M${num(x + top)} ${num(y)}`,
    `H${num(x + w - top)}`,
    top ? `A${top} ${top} 0 0 1 ${num(x + w)} ${num(y + top)}` : "",
    `V${num(y + h - bottom)}`,
    bottom ? `A${bottom} ${bottom} 0 0 1 ${num(x + w - bottom)} ${num(y + h)}` : "",
    `H${num(x + bottom)}`,
    bottom ? `A${bottom} ${bottom} 0 0 1 ${num(x)} ${num(y + h - bottom)}` : "",
    `V${num(y + top)}`,
    top ? `A${top} ${top} 0 0 1 ${num(x + top)} ${num(y)}` : "",
    "Z",
  ]
    .filter(Boolean)
    .join(" ");
}

function primitive(p: ScenePrimitive): string {
  switch (p.kind) {
    case "rect": {
      const opacity = p.fillOpacity !== undefined ? ` fill-opacity="${p.fillOpacity}"` : "";
      const stroke = p.stroke ? ` stroke="${attr(p.stroke)}" stroke-width="${CARD.border}"` : "";
      if (Array.isArray(p.radius)) {
        const [top, bottom] = p.radius;
        return `<path d="${roundedPath(p.x, p.y, p.width, p.height, top, bottom)}" fill="${attr(p.fill)}"${opacity}${stroke}/>`;
      }
      return `<rect x="${num(p.x)}" y="${num(p.y)}" width="${num(p.width)}" height="${num(p.height)}" rx="${p.radius}" fill="${attr(p.fill)}"${opacity}${stroke}/>`;
    }
    case "line":
      return `<line x1="${num(p.x1)}" y1="${num(p.y1)}" x2="${num(p.x2)}" y2="${num(p.y2)}" stroke="${attr(p.stroke)}" stroke-width="1"/>`;
    case "text":
      return `<text x="${num(p.x)}" y="${num(p.y)}" dominant-baseline="central" ${fontAttributes(p.font)} fill="${attr(p.fill)}">${escapeXml(p.text)}</text>`;
    case "icon": {
      const k = p.size / KEY_ICON.viewBox;
      return `<g transform="translate(${num(p.x)} ${num(p.y)}) scale(${num(k)})"><path d="${KEY_ICON.path}" fill="none" stroke="${attr(p.stroke)}" stroke-width="${KEY_ICON.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${KEY_ICON.dot.cx}" cy="${KEY_ICON.dot.cy}" r="${KEY_ICON.dot.r}" fill="${attr(p.stroke)}" stroke="${attr(p.stroke)}" stroke-width="${KEY_ICON.strokeWidth}"/></g>`;
    }
  }
}

/** The SVG document for `scene` (UTF-8 text). */
export function writeSvg(scene: Scene): string {
  const { area, pixelSize, colors } = scene;
  const edges = scene.edges
    .map(
      (e) =>
        `<path d="${attr(e.path)}" fill="none" stroke="${attr(e.stroke)}" stroke-width="1.5"${e.dashed ? ' stroke-dasharray="4 4"' : ""} marker-start="url(#${markerId(e.start)})" marker-end="url(#${markerId(e.end)})"/>`,
    )
    .join("");
  const tables = scene.tables.map((t) => `<g>${t.primitives.map(primitive).join("")}</g>`).join("");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(pixelSize.width)}" height="${num(pixelSize.height)}" viewBox="${num(area.x)} ${num(area.y)} ${num(area.width)} ${num(area.height)}">`,
    `<title>${escapeXml(scene.title)}</title>`,
    `<defs>${markerDefs(colors.markerFill, colors.ink)}</defs>`,
    `<g>${edges}</g>`,
    `<g>${tables}</g>`,
    "</svg>",
  ].join("");
}
