/** A small icon for a PostgreSQL type's family (decorative: the type name is always shown too). */
import {
  Binary,
  Braces,
  Brackets,
  Calendar,
  CaseSensitive,
  Clock,
  Hash,
  KeySquare,
  Shapes,
  ToggleLeft,
} from "lucide-react";
import { typeFamily, type TypeFamily } from "@/app/worksheet/results";

const ICONS: Record<TypeFamily, typeof Hash> = {
  number: Hash,
  text: CaseSensitive,
  boolean: ToggleLeft,
  date: Calendar,
  time: Clock,
  json: Braces,
  uuid: KeySquare,
  binary: Binary,
  array: Brackets,
  other: Shapes,
};

export function TypeIcon({ type, className = "" }: { type: string; className?: string }) {
  const Icon = ICONS[typeFamily(type)];
  return (
    <Icon aria-hidden="true" className={`size-3.5 shrink-0 text-muted-foreground ${className}`} />
  );
}
