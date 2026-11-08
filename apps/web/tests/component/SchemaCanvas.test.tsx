/**
 * T032 — canvas base: nodes/edges derived from the store, one Tab stop, and React Flow's own
 * keyboard handling disabled so Delete and arrow keys cannot bypass the command layer
 * (FR-013, US-6, ui-commands.md focus model).
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SchemaCanvas } from "@/components/canvas/SchemaCanvas";
import { EditorStoreProvider, createEditorStore } from "@/app/store";
import { selectEdges, selectNodes } from "@/app/canvasSelectors";
import { createIdFactory } from "@/domain/ids";
import { deepFreeze, emptyModel, type Model } from "@/domain/model";
import { createValidationEngine } from "@/domain/validation/engine";

const T1 = "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E";
const T2 = "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8Z";
const C1 = "col_01JC8Q4Z6N7Y5V3K2M1H0G9F8F";
const C2 = "col_01JC8Q4Z6N7Y5V3K2M1H0G9F90";

function twoTables(): Model {
  const base = emptyModel();
  const column = (id: string, name: string) => ({
    id,
    name,
    dataType: "bigint" as const,
    length: null,
    precision: null,
    scale: null,
    nullable: false,
    default: null,
    identity: false,
  });
  return deepFreeze({
    ...base,
    schema: {
      tables: [
        {
          id: T1,
          name: "customer",
          columns: [column(C1, "id")],
          primaryKey: {
            id: "pk_01JC8Q4Z6N7Y5V3K2M1H0G9F8G",
            name: null,
            columnIds: [C1] as [string],
          },
          uniqueConstraints: [],
          indexes: [],
        },
        {
          id: T2,
          name: "order",
          columns: [column(C2, "customer_id")],
          primaryKey: null,
          uniqueConstraints: [],
          indexes: [],
        },
      ],
      foreignKeys: [
        {
          id: "fk_01JC8Q4Z6N7Y5V3K2M1H0G9F8H",
          name: null,
          childTableId: T2,
          childColumnIds: [C2] as [string],
          parentTableId: T1,
          parentColumnIds: [C1] as [string],
          onDelete: "NO ACTION" as const,
          onUpdate: "NO ACTION" as const,
        },
      ],
    },
    layout: {
      tables: { [T1]: { x: 96, y: 64 }, [T2]: { x: 400, y: 64 } },
      viewport: base.layout.viewport,
    },
  });
}

function renderCanvas(model: Model) {
  const store = createEditorStore({ ids: createIdFactory(), engine: createValidationEngine() });
  act(() => store.getState().load(model));
  render(
    <EditorStoreProvider store={store}>
      <div style={{ width: 1000, height: 800 }}>
        <SchemaCanvas />
      </div>
    </EditorStoreProvider>,
  );
  return store;
}

describe("canvas selectors", () => {
  it("derive one node per table at its layout position, and one edge per foreign key", () => {
    const model = twoTables();
    const nodes = selectNodes(model, null, null);
    expect(nodes.map((n) => [n.id, n.position])).toEqual([
      [T1, { x: 96, y: 64 }],
      [T2, { x: 400, y: 64 }],
    ]);
    expect(selectEdges(model).map((e) => [e.source, e.target])).toEqual([[T2, T1]]);
  });

  it("are memoized for the same inputs (no re-render churn)", () => {
    const model = twoTables();
    expect(selectNodes(model, null, null)).toBe(selectNodes(model, null, null));
    expect(selectEdges(model)).toBe(selectEdges(model));
  });

  it("give exactly one node the roving tab stop: the focused table, else the first by name", () => {
    const model = twoTables();
    const tabStops = (focused: string | null) =>
      selectNodes(model, null, focused)
        .filter((n) => n.data.tabStop)
        .map((n) => n.id);
    expect(tabStops(null)).toEqual([T1]); // "customer" < "order"
    expect(tabStops(T2)).toEqual([T2]);
    expect(tabStops("tbl_gone")).toEqual([T1]);
  });
});

describe("SchemaCanvas", () => {
  it("renders the grid canvas with a node per table", () => {
    renderCanvas(twoTables());
    expect(screen.getByRole("group", { name: /Table customer/ })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /Table order/ })).toBeInTheDocument();
  });

  it("is a single Tab stop: exactly one focusable element with tabindex=0 inside the canvas", () => {
    renderCanvas(twoTables());
    const canvas = screen.getByTestId("schema-canvas");
    const stops = canvas.querySelectorAll('[tabindex="0"]');
    expect(stops).toHaveLength(1);
    expect(stops[0]).toHaveAccessibleName(/Table customer/);
  });

  it("makes the canvas itself the tab stop when there are no tables", () => {
    renderCanvas(emptyModel());
    const canvas = screen.getByTestId("schema-canvas");
    expect(canvas).toHaveAttribute("tabindex", "0");
    expect(canvas.querySelectorAll('[tabindex="0"]')).toHaveLength(0);
  });

  it("does not let Delete or arrow keys change the model outside the command layer", () => {
    const model = twoTables();
    const store = renderCanvas(model);
    const before = store.getState();
    const node = screen.getByRole("group", { name: /Table customer/ });
    node.focus();
    for (const key of ["Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
      fireEvent.keyDown(node, { key });
      fireEvent.keyDown(screen.getByTestId("schema-canvas"), { key });
    }
    const after = store.getState();
    expect(after.model).toBe(before.model);
    expect(after.model.schema.tables).toHaveLength(2);
    expect(after.model.layout.tables).toEqual(model.layout.tables);
    expect(after.revision).toBe(before.revision);
  });
});

describe("keeping the focused table visible (US-1 #1, WCAG 2.4.11)", () => {
  it("pans, without zooming, to bring a newly focused off-screen table into view", async () => {
    const model = twoTables();
    const far = deepFreeze({
      ...model,
      layout: { ...model.layout, tables: { ...model.layout.tables, [T2]: { x: 4000, y: 3000 } } },
    });
    const store = renderCanvas(far);
    const viewport = () =>
      document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform ?? "";
    const before = viewport();
    act(() => store.getState().setFocusedTable(T2));
    await new Promise((r) => setTimeout(r, 0));
    expect(viewport()).not.toBe(before);
    expect(viewport()).toMatch(/translate\(-\d/);
    expect(viewport()).toContain("scale(1)");
  });
});

describe("relationship edges (T063)", () => {
  it("label the edge with its readable description, never raw IDs", () => {
    renderCanvas(twoTables());
    const edge = document.querySelector(".react-flow__edge");
    expect(edge?.getAttribute("aria-label")).toBe(
      "order.customer_id references customer.id, one-to-many, mandatory",
    );
    expect(edge?.getAttribute("aria-label")).not.toMatch(/tbl_/);
    expect(edge?.querySelector("[data-relationship]")?.getAttribute("data-cardinality")).toBe(
      "ONE_TO_MANY",
    );
  });
});

describe("applying the loaded viewport (T077)", () => {
  it("sets React Flow's viewport from the model after load(), not only on mount", async () => {
    const store = renderCanvas(emptyModel());
    const transform = () =>
      document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform ?? "";
    const base = twoTables();
    const opened = deepFreeze({
      ...base,
      layout: { ...base.layout, viewport: { x: 120, y: -40, zoomPercent: 150 } },
    });
    act(() => store.getState().load(opened));
    await new Promise((r) => setTimeout(r, 0));
    expect(transform()).toContain("translate(120px, -40px)");
    expect(transform()).toContain("scale(1.5)");
  });
});
