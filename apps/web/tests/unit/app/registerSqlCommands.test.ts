/** `sql.generate` command (feature 003, T054; FR-001). */
import { describe, expect, it, vi } from "vitest";
import { COMMAND_IDS, createCommandRegistry } from "@/app/commands";
import { registerSqlCommands } from "@/app/registerSqlCommands";

describe("sql.generate", () => {
  it("is a known command ID", () => {
    expect(COMMAND_IDS).toContain("sql.generate");
  });

  it("registers 'Generate SQL' with Mod+Alt+G, always enabled, and starts a generation", () => {
    const registry = createCommandRegistry();
    const generate = vi.fn(async () => undefined);
    const off = registerSqlCommands(registry, { generate });
    const command = registry.get("sql.generate");
    expect(command).toMatchObject({
      title: "Generate SQL",
      shortcuts: ["Mod+Alt+G"],
      scope: "global",
    });
    expect(command?.isEnabled?.() ?? true).toBe(true);
    expect(registry.run("sql.generate")).toBe(true);
    expect(generate).toHaveBeenCalledTimes(1);
    off();
    expect(registry.get("sql.generate")).toBeUndefined();
  });
});
