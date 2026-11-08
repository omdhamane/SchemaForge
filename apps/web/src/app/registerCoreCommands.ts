/**
 * Core commands available from Phase 2 on: F6 / Shift+F6 region cycling (T033, US-6 #4).
 * Story phases register their own commands (registerModelCommands.ts, registerFileCommands.ts, …).
 */
import type { CommandRegistry } from "./commands";
import { cycleRegion } from "./regions";

export function registerCoreCommands(registry: CommandRegistry): () => void {
  const offs = [
    registry.register({
      id: "region.next",
      title: "Next region",
      shortcuts: ["F6"],
      scope: "global",
      run: () => cycleRegion(1),
    }),
    registry.register({
      id: "region.prev",
      title: "Previous region",
      shortcuts: ["Shift+F6"],
      scope: "global",
      run: () => cycleRegion(-1),
    }),
  ];
  return () => offs.forEach((off) => off());
}
