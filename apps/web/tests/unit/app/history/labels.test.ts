/**
 * T013 (feature 006; FR-013): every model-changing command has a history label, and the label
 * names the object it changed ("rename table customer").
 */
import { describe, expect, it } from "vitest";
import { apply } from "@/domain/commands/core";
import { setViewport } from "@/domain/commands/layoutCommands";
import { historyLabel, LABELLED_COMMAND_TYPES } from "@/app/history/labels";
import { testContext } from "../../../support/domain";
import { STEPS, startModel } from "../../../support/historySteps";

describe("history labels", () => {
  it("covers every model-changing command type", () => {
    expect([...new Set(STEPS.map((s) => s.type))].sort()).toEqual(
      [...LABELLED_COMMAND_TYPES].sort(),
    );
  });

  it("names the changed object", () => {
    const ctx = testContext(3);
    let model = startModel();
    for (const step of STEPS) {
      const command = step.build(model);
      const result = apply({ model, revision: 0 }, command, ctx);
      if (!result.ok) throw new Error(`${step.type}: ${result.reason}`);
      expect(historyLabel(command, model, result.model), step.type).toBe(step.label);
      model = result.model;
    }
  });

  it("falls back to a generic phrase for an unknown command", () => {
    const model = startModel();
    expect(historyLabel(setViewport({ x: 1, y: 1, zoomPercent: 100 }), model, model)).toBe(
      "change",
    );
  });
});
