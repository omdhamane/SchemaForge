/** T031 — application shell: header, Modeling Tools, canvas, Properties (FR-001). */
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppShell } from "@/components/shell/AppShell";
import { EditorStoreProvider, createEditorStore } from "@/app/store";
import { createIdFactory } from "@/domain/ids";
import { createValidationEngine } from "@/domain/validation/engine";

function renderShell() {
  const store = createEditorStore({ ids: createIdFactory(), engine: createValidationEngine() });
  return render(
    <EditorStoreProvider store={store}>
      <AppShell />
    </EditorStoreProvider>,
  );
}

describe("AppShell", () => {
  it("renders the four regions as labelled landmarks in reference order", () => {
    renderShell();
    const banner = screen.getByRole("banner");
    const tools = screen.getByRole("complementary", { name: "Modeling Tools" });
    const canvas = screen.getByRole("main", { name: "Schema canvas" });
    const properties = screen.getByRole("complementary", { name: "Properties" });

    const order = [banner, tools, canvas, properties].map((el) => el.getAttribute("data-region"));
    expect(order).toEqual(["header", "modeling-tools", "canvas", "properties"]);
    // DOM order matches visual order (left → right) for screen readers and Tab.
    expect(tools.compareDocumentPosition(canvas) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      canvas.compareDocumentPosition(properties) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows the product name, Save/Open, the validation status, and help in the header", () => {
    renderShell();
    const banner = screen.getByRole("banner");
    expect(
      within(banner).getByRole("heading", { level: 1, name: "SchemaForge home" }),
    ).toBeInTheDocument();
    expect(within(banner).getByRole("button", { name: "Open" })).toBeInTheDocument();
    expect(within(banner).getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(within(banner).getByRole("status")).toHaveTextContent("Valid");
    expect(within(banner).getByRole("button", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("uses the navy header token instead of hard-coded colors", () => {
    renderShell();
    expect(screen.getByRole("banner").className).toMatch(/\bbg-header\b/);
  });

  it("shows an empty-state hint in Properties when nothing is selected", () => {
    renderShell();
    expect(
      within(screen.getByRole("complementary", { name: "Properties" })).getByText(
        /Select a table/i,
      ),
    ).toBeInTheDocument();
  });
});
