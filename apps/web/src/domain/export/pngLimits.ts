/**
 * PNG size limits (feature 008, FR-022): what browsers reliably draw into one canvas.
 */
export const PNG_MAX_SIDE = 16_384;
export const PNG_MAX_PIXELS = 100_000_000;

/** The PNG's size in pixels for an output of `size` (at scale 1) drawn at `scale`. */
export function pngSize(size: { width: number; height: number }, scale: number) {
  return { width: Math.ceil(size.width * scale), height: Math.ceil(size.height * scale) };
}

/** True when a PNG of this size can't be drawn (either side or the pixel count is too large). */
export function pngTooLarge({ width, height }: { width: number; height: number }): boolean {
  return width > PNG_MAX_SIDE || height > PNG_MAX_SIDE || width * height > PNG_MAX_PIXELS;
}
