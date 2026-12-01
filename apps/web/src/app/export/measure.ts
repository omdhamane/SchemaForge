/**
 * Text measurement for the export (feature 008, research R4): Canvas 2D `measureText` with the
 * canvas's own fonts, cached per font and string (a 100-table model measures each type and name
 * once). Waits for the bundled fonts first, so a cold start doesn't measure a fallback font.
 */
import { FONTS, type FontKey, type Measure } from "@/domain/export/scene";

export async function createMeasure(doc: Document = document): Promise<Measure> {
  if (doc.fonts) {
    await Promise.all(
      [...new Set(Object.values(FONTS))].map((font) => doc.fonts.load(font).catch(() => [])),
    );
  }
  const context = doc.createElement("canvas").getContext("2d");
  const cache = new Map<string, number>();
  return (text: string, font: FontKey) => {
    const key = `${font}\u0000${text}`;
    const known = cache.get(key);
    if (known !== undefined) return known;
    let width: number;
    if (context) {
      context.font = FONTS[font];
      width = context.measureText(text).width;
    } else {
      width = [...text].length * 7; // no canvas (tests): a rough estimate
    }
    cache.set(key, width);
    return width;
  };
}
