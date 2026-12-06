/** Collapsed side panels: kept per user, and expanded when a command focuses something inside. */
import { beforeEach, describe, expect, it } from "vitest";
import { readPreferences } from "@/app/dashboard/preferences";
import { createSidePanelsStore, expandPanelOf } from "@/app/sidePanels";

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
});

describe("side panels", () => {
  it("both start expanded, and a collapsed panel is saved for that user only", () => {
    const store = createSidePanelsStore();
    store.getState().load("u1");
    expect(store.getState().collapsed.size).toBe(0);
    store.getState().toggle("properties");
    store.getState().setCollapsed("modelingTools", true);
    expect(readPreferences("u1").collapsedPanels).toEqual(["modelingTools", "properties"]);
    expect(readPreferences("u2").collapsedPanels).toEqual([]);

    const reloaded = createSidePanelsStore();
    reloaded.getState().load("u1");
    expect([...reloaded.getState().collapsed].sort()).toEqual(["modelingTools", "properties"]);
    reloaded.getState().toggle("properties");
    expect(readPreferences("u1").collapsedPanels).toEqual(["modelingTools"]);
  });

  it("expandPanelOf opens the collapsed panel around an element", () => {
    const store = createSidePanelsStore();
    store.getState().load(null);
    store.getState().setCollapsed("properties", true);
    document.body.innerHTML =
      '<aside data-region="properties"><input id="name"></aside><main data-region="canvas"><p id="c"></p></main>';
    expect(expandPanelOf(document.getElementById("c"), store)).toBe(false);
    expect(expandPanelOf(document.getElementById("name"), store)).toBe(true);
    expect(store.getState().collapsed.has("properties")).toBe(false);
    expect(expandPanelOf(document.getElementById("name"), store)).toBe(false);
  });
});
