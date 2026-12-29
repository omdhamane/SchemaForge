/** A column type's icon (feature 019; FR-004, FR-009), with the type as its text alternative. */
import { Binary, Braces, Calendar, Hash, Shapes, ToggleLeft, Type } from "lucide-react";
import { typeCategory } from "@/app/worksheet/resultTools";

const ICONS = {
  number: Hash,
  text: Type,
  boolean: ToggleLeft,
  time: Calendar,
  json: Braces,
  binary: Binary,
  other: Shapes,
} as const;

export function TypeIcon({ type, labelled = false }: { type: string; labelled?: boolean }) {
  const Icon = ICONS[typeCategory(type)];
  return labelled ? (
    <Icon role="img" aria-label={type} className="size-3.5 shrink-0 text-muted-foreground" />
  ) : (
    <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
  );
}
