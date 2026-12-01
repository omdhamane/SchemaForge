/** T012 (feature 008; FR-020, FR-031, FR-032, FR-042, SC-004): the SVG writer. */
import { describe, expect, it } from "vitest";
import { EXPORT_COLORS } from "@/domain/export/colors";
import { buildScene } from "@/domain/export/scene";
import { escapeXml, writeSvg } from "@/domain/export/svg";
import { deepFreeze, type Model } from "@/domain/model";
import { checkSvgProfile } from "./svgProfile";
import { fakeMeasure, fixture } from "./support";

const svgOf = (model: Model, title = "shop — SchemaForge diagram") =>
  writeSvg(
    buildScene({
      model,
      area: { kind: "whole" },
      title,
      colors: EXPORT_COLORS,
      measure: fakeMeasure,
    }),
  );

function parse(svg: string): Document {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
  return doc;
}

describe("writeSvg", () => {
  it("is a well-formed standalone SVG with a viewBox, a size and a title", () => {
    const doc = parse(svgOf(fixture("junction-table.json")));
    const root = doc.documentElement;
    expect(root.getAttribute("viewBox")).toMatch(/^-?\d+ -?\d+ \d+ \d+$/);
    expect(Number(root.getAttribute("width"))).toBeGreaterThan(0);
    expect(doc.querySelector("title")?.textContent).toBe("shop — SchemaForge diagram");
    expect(doc.querySelectorAll("marker")).toHaveLength(4);
    expect(checkSvgProfile(doc)).toEqual([]);
  });

  it("holds the drawn text as real text, and nothing else (FR-031)", () => {
    const model = fixture("junction-table.json");
    const svg = svgOf(model);
    for (const t of model.schema.tables) expect(svg).toContain(`>${t.name}<`);
    expect(svg).not.toMatch(/tbl_|col_|<!--|style=|class=|foreignObject|<image|<use|xlink|data:/);
    expect(svg.match(/https?:\/\/[^"]*/g)).toEqual(["http://www.w3.org/2000/svg"]);
  });

  it("escapes hostile names so they stay text (FR-032)", () => {
    const model = fixture("minimal.json");
    const table = model.schema.tables[0]!;
    const hostile = `</text><script>alert(1)</script><text a="&'\u0000]]>`;
    const m = deepFreeze({
      ...model,
      schema: {
        ...model.schema,
        tables: [
          { ...table, name: hostile, columns: table.columns.map((c) => ({ ...c, name: hostile })) },
        ],
      },
    }) as Model;
    const svg = writeSvg(
      buildScene({
        model: m,
        area: { kind: "whole" },
        title: hostile,
        colors: EXPORT_COLORS,
        measure: () => 1,
      }),
    );
    const doc = parse(svg);
    expect(checkSvgProfile(doc)).toEqual([]);
    expect(doc.getElementsByTagName("script")).toHaveLength(0);
    expect(doc.querySelector("title")?.textContent).toBe(hostile.replace("\u0000", ""));
  });

  it("escapeXml drops characters XML forbids and keeps astral ones", () => {
    expect(escapeXml("a\u0001b￾c😀<&>\"'")).toBe("abc😀&lt;&amp;&gt;&quot;&apos;");
  });
});
