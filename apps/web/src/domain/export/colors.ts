/**
 * The design tokens the export draws with (feature 008, FR-013), resolved from
 * `design-tokens/tokens.json` (the same source as the canvas's CSS variables).
 */
import tokens from "design-tokens/tokens.json";
import type { SceneColors } from "./scene";

const c = tokens.color;

export const EXPORT_COLORS: SceneColors = {
  surface: c.brand.white,
  cardBorder: c.neutral["card-border"],
  header: c.brand.navy,
  headerText: c.brand.white,
  ink: c.brand.navy,
  mutedText: c.neutral["muted-text"],
  divider: c.neutral.divider,
  amber: c.brand.amber,
  amberText: c["text-safe"]["amber-text"],
  flagFill: c.neutral["surface-muted"],
  markerFill: c.brand.white,
};
