/** Collapsed side panels (feature 009, FR-010, data-model "Preferences"). */
import { beforeEach, describe, expect, it } from "vitest";
import { readPreferences } from "@/app/dashboard/preferences";
import { storageKey } from "@/app/dashboard/userStorage";
import { createPanelsStore, openPanelOf } from "@/app/panels";

beforeEach(() => localStorage.clear());

describe("panel preferences", () => {
  it("default to expanded", () => {
    expect(readPreferences("u1").panels).toEqual({});
  });

  it("ignore unknown values", () => {
    localStorage.setItem(
      storageKey("prefs", "u1"),
      JSON.stringify({ panels: { modelingTools: "collapsed", properties: "sideways", other: 1 } }),
    );
    expect(readPreferences("u1").panels).toEqual({ modelingTools: "collapsed" });
  });

  it("persist per user and load back", () => {
    const store = createPanelsStore();
    store.getState().load("u1");
    store.getState().setCollapsed("properties", true);
    const again = createPanelsStore();
    again.getState().load("u1");
    expect(again.getState().collapsed).toEqual({ properties: true });
    again.getState().load("u2");
    expect(again.getState().collapsed).toEqual({});
  });
});

describe("openPanelOf", () => {
  it("expands the collapsed panel that contains the element", () => {
    const store = createPanelsStore();
    store.getState().setCollapsed("modelingTools", true);
    const panel = document.createElement("aside");
    panel.dataset.panelId = "modelingTools";
    const inner = document.createElement("button");
    panel.append(inner);
    expect(openPanelOf(inner, store)).toBe(true);
    expect(store.getState().collapsed).toEqual({});
    expect(openPanelOf(inner, store)).toBe(false);
    expect(openPanelOf(document.createElement("div"), store)).toBe(false);
  });
});
