/** Collapse buttons of the side panels (feature 009, FR-010, contracts/ui.md). */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { panelsStore } from "@/app/panels";
import { createEditorStore, EditorStoreProvider } from "@/app/store";
import { PropertiesPanel } from "@/components/properties/PropertiesPanel";
import { ModelingTools } from "@/components/shell/ModelingTools";
import { startModel } from "../../support/historySteps";

beforeEach(() => {
  localStorage.clear();
  panelsStore.getState().load(null);
  render(
    <EditorStoreProvider store={createEditorStore({ model: startModel() })}>
      <ModelingTools />
      <PropertiesPanel />
    </EditorStoreProvider>,
  );
});

describe.each([
  ["Modeling Tools", "modelingTools", "Add Table"],
  ["Properties", "properties", "Select a table on the canvas to edit its properties."],
] as const)("%s panel", (label, id, contentText) => {
  it("collapses and expands, keeping focus on the toggle and saving the state", async () => {
    const user = userEvent.setup();
    const collapse = screen.getByRole("button", { name: `Collapse ${label}` });
    expect(collapse).toHaveAttribute("aria-expanded", "true");
    await user.click(collapse);

    const expand = screen.getByRole("button", { name: `Expand ${label}` });
    expect(expand).toBe(collapse);
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(document.activeElement).toBe(expand);
    expect(document.querySelector(`[data-panel-id="${id}"]`)).toHaveAttribute("data-collapsed");
    expect(screen.getByText(contentText)).not.toBeVisible();
    expect(JSON.parse(localStorage.getItem("schemaforge:v1:prefs:local")!).panels[id]).toBe(
      "collapsed",
    );

    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: `Collapse ${label}` })).toBe(collapse);
    expect(screen.getByText(contentText)).toBeVisible();
  });
});
