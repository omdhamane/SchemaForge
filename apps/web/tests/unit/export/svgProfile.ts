/**
 * SC-004 (feature 008): the SVG profile check, shared by the unit tests and the e2e (which parses
 * downloaded files). Returns the violations; an empty list means the file only uses allowed
 * elements and attributes, and markers are referenced locally.
 */
export const SVG_ELEMENTS = new Set([
  "svg",
  "g",
  "title",
  "defs",
  "marker",
  "rect",
  "path",
  "circle",
  "line",
  "text",
  "tspan",
  "clipPath",
]);

export const SVG_ATTRIBUTES = new Set([
  "xmlns",
  "width",
  "height",
  "viewBox",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "rx",
  "cx",
  "cy",
  "r",
  "d",
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "font-family",
  "font-size",
  "font-weight",
  "dominant-baseline",
  "transform",
  "marker-start",
  "marker-end",
  "id",
  "refX",
  "refY",
  "markerWidth",
  "markerHeight",
  "markerUnits",
  "orient",
]);

export function checkSvgProfile(doc: Document): string[] {
  const problems: string[] = [];
  for (const el of doc.getElementsByTagName("*")) {
    if (!SVG_ELEMENTS.has(el.localName)) problems.push(`element ${el.localName}`);
    for (const a of el.attributes) {
      if (!SVG_ATTRIBUTES.has(a.name)) problems.push(`${el.localName}@${a.name}`);
      if (a.name.startsWith("marker-") && !/^url\(#m-[a-z]+\)$/.test(a.value)) {
        problems.push(`${el.localName}@${a.name}=${a.value}`);
      }
    }
  }
  return problems;
}
