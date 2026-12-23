/**
 * T015, T026, T030, T038 (feature 007; FR-001 - FR-007, FR-036, FR-057, FR-060, FR-061): the
 * "Import SQL" dialog: script step, review with summary and report, local and project import,
 * refusals and unavailability.
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ImportResult, ReportItem } from "@/app/sqlImport/requestImport";
import { createImportSqlStore, type ImportSqlDeps } from "@/app/sqlImport/store";
import { ImportSqlDialog } from "@/components/dialogs/ImportSqlDialog";
import { reportText } from "@/components/sqlImport/ImportReport";
import { startModel } from "../../support/historySteps";

const summary = {
  tables: 2,
  columns: 3,
  primaryKeys: 2,
  uniqueConstraints: 0,
  indexes: 0,
  relationships: 1,
  statements: 4,
  skipped: 1,
  changed: 1,
  errors: 1,
};
const report: ReportItem[] = [
  { code: "SF-I001", severity: "skipped", line: 9, message: "`CREATE VIEW` isn't imported." },
  { code: "SF-I003", severity: "changed", line: 3, message: "Column t.m has type `money`." },
  { code: "SF-I008", severity: "error", line: 5, message: "Foreign key refers to table x." },
];

function setup(overrides: Partial<ImportSqlDeps> = {}, signedIn = false, result?: ImportResult) {
  const deps: ImportSqlDeps = {
    request: vi.fn(
      async () => result ?? { kind: "ready" as const, model: startModel(), summary, report },
    ),
    layout: vi.fn(async () => ({})),
    signedIn: () => signedIn,
    openLocal: vi.fn(async () => true),
    createProject: vi.fn(async () => ({ ok: true as const })),
    ...overrides,
  };
  const store = createImportSqlStore(deps);
  render(<ImportSqlDialog store={store} signedIn={signedIn} />);
  act(() => store.getState().openDialog());
  return { store, deps };
}

const dialog = () => screen.getByRole("dialog", { name: "Import SQL" });
const textarea = () => within(dialog()).getByRole("textbox", { name: "SQL script" });

describe("ImportSqlDialog — script step", () => {
  it("focuses the labelled script field and counts its size", async () => {
    setup();
    expect(textarea()).toHaveFocus();
    await userEvent.type(textarea(), "CREATE TABLE t ();");
    expect(within(dialog()).getByText("18 bytes of 1 MB")).toBeInTheDocument();
  });

  it("reads a chosen file, and refuses one over 1 MB before reading it", async () => {
    const { store } = setup();
    const text = vi.fn(async () => "CREATE TABLE a ();");
    await act(() => store.getState().chooseFile({ name: "shop.sql", size: 18, text }));
    expect(textarea()).toHaveValue("CREATE TABLE a ();");
    expect(store.getState().projectName).toBe("shop");
    const big = vi.fn(async () => "");
    await act(() =>
      store.getState().chooseFile({ name: "big.sql", size: 2 * 1024 * 1024, text: big }),
    );
    expect(big).not.toHaveBeenCalled();
    expect(within(dialog()).getByRole("alert")).toHaveTextContent("larger than 1 MB");
  });

  it("shows a refusal and keeps the text", async () => {
    setup({}, false, { kind: "refused", message: "The script has more than 10,000 statements." });
    await userEvent.type(textarea(), "x");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Read script" }));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("10,000 statements");
    expect(textarea()).toHaveValue("x");
  });

  it("says SQL import is temporarily unavailable", async () => {
    setup({}, false, { kind: "unavailable", correlationId: "c" });
    await userEvent.type(textarea(), "x");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Read script" }));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent(
      "SQL import is temporarily unavailable",
    );
  });
});

describe("ImportSqlDialog — dialect (feature 012)", () => {
  it("detects automatically by default, sends the chosen dialect and says how it was read", async () => {
    const { deps } = setup({}, false, {
      kind: "ready",
      model: startModel(),
      summary,
      report,
      readAs: "sqlserver",
    });
    const select = within(dialog()).getByRole("combobox", { name: "Dialect" });
    expect(select).toHaveValue("auto");
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Detect automatically", "PostgreSQL", "SQL Server (T-SQL)"]);
    await userEvent.type(textarea(), "CREATE TABLE dbo.t (id int)");
    await userEvent.selectOptions(select, "sqlserver");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Read script" }));
    await screen.findByRole("heading", { name: "What will be imported" });
    expect(deps.request).toHaveBeenCalledWith("CREATE TABLE dbo.t (id int)", "sqlserver");
    expect(screen.getByTestId("import-read-as")).toHaveTextContent("Read as SQL Server (T-SQL)");
  });

  it("says PostgreSQL when the engine doesn't say otherwise", async () => {
    const { deps } = setup();
    await userEvent.type(textarea(), "CREATE TABLE t ();");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Read script" }));
    await screen.findByRole("heading", { name: "What will be imported" });
    expect(deps.request).toHaveBeenCalledWith("CREATE TABLE t ();", "auto");
    expect(screen.getByTestId("import-read-as")).toHaveTextContent("Read as PostgreSQL");
  });
});

describe("ImportSqlDialog — review", () => {
  async function review(signedIn = false, overrides: Partial<ImportSqlDeps> = {}) {
    const setupResult = setup(overrides, signedIn);
    await userEvent.type(textarea(), "CREATE TABLE t ();");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Read script" }));
    await screen.findByRole("heading", { name: "What will be imported" });
    return setupResult;
  }

  it("shows the summary, the report grouped errors first, and focuses the heading", async () => {
    await review();
    expect(screen.getByRole("heading", { name: "What will be imported" })).toHaveFocus();
    const groups = within(dialog())
      .getAllByRole("heading", { level: 4 })
      .map((h) => h.textContent);
    expect(groups).toEqual(["Not imported (1)", "Changed (1)", "Skipped (1)"]);
    expect(within(dialog()).getByText("Line 5:")).toBeInTheDocument();
    expect(within(dialog()).getByRole("button", { name: "Import with 1 problem" })).toBeEnabled();
    expect(screen.getByTestId("import-announcement")).toHaveTextContent(
      "Read 4 statements: 2 tables, 1 relationship, 3 items in the report.",
    );
  });

  it("copies the report as plain text", () => {
    expect(reportText(report)).toBe(
      "Line 9 [SF-I001] `CREATE VIEW` isn't imported.\n" +
        "Line 3 [SF-I003] Column t.m has type `money`.\n" +
        "Line 5 [SF-I008] Foreign key refers to table x.",
    );
  });

  it("signed out: lays out, then opens the model locally (after the unsaved question)", async () => {
    const { deps } = await review(false, {
      layout: vi.fn(async () => ({ any: { x: 16, y: 32 } })),
    });
    await userEvent.click(within(dialog()).getByRole("button", { name: /^Import/ }));
    await waitFor(() => expect(deps.openLocal).toHaveBeenCalledOnce());
    const model = vi.mocked(deps.openLocal).mock.calls[0]![0];
    expect(model.layout.tables).toEqual({ any: { x: 16, y: 32 } });
    expect(deps.layout).toHaveBeenCalledBefore(vi.mocked(deps.openLocal));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("import-announcement")).toHaveTextContent("Imported 2 tables.");
  });

  it("signed out: keeps the dialog when the user keeps their unsaved changes", async () => {
    await review(false, { openLocal: vi.fn(async () => false) });
    await userEvent.click(within(dialog()).getByRole("button", { name: /^Import/ }));
    expect(await screen.findByRole("dialog", { name: "Import SQL" })).toBeInTheDocument();
  });

  it("signed in: a project name, and a refusal marks it invalid without creating anything", async () => {
    const createProject = vi
      .fn<ImportSqlDeps["createProject"]>()
      .mockResolvedValueOnce({ ok: false, message: "A project with this name exists." })
      .mockResolvedValueOnce({ ok: true });
    const { deps } = await review(true, { createProject });
    const name = within(dialog()).getByRole("textbox", { name: "Schema name" });
    expect(name).toHaveValue("Imported schema");
    await userEvent.click(within(dialog()).getByRole("button", { name: /^Import/ }));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("exists");
    expect(name).toHaveAttribute("aria-invalid", "true");
    await userEvent.clear(name);
    await userEvent.type(name, "Shop 2");
    await userEvent.click(within(dialog()).getByRole("button", { name: /^Import/ }));
    await waitFor(() =>
      expect(createProject).toHaveBeenLastCalledWith("Shop 2", expect.anything()),
    );
    expect(deps.openLocal).not.toHaveBeenCalled();
  });

  it("Back returns to the script with the text", async () => {
    await review();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Back" }));
    expect(textarea()).toHaveValue("CREATE TABLE t ();");
    expect(textarea()).toHaveFocus();
  });
});

describe("ImportSqlDialog — rows from INSERT statements (feature 014)", () => {
  const empty = { ...summary, tables: 0, columns: 0, primaryKeys: 0, relationships: 0, errors: 0 };
  const inserts = [
    {
      table: "customer",
      line: 7,
      column: 1,
      columns: null,
      rows: [
        { line: 7, values: ["1"] },
        { line: 8, values: ["2"] },
      ],
    },
    { table: "order", line: 9, column: 1, columns: ["id"], rows: [{ line: 9, values: ["1"] }] },
  ];

  it("shows the rows per table and imports them with the new model", async () => {
    const { deps } = setup({}, false, {
      kind: "ready",
      model: startModel(),
      summary: { ...summary, errors: 0 },
      report: [],
      inserts,
    });
    await userEvent.type(textarea(), "x");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Read script" }));
    const rows = await within(dialog()).findByRole("heading", { name: "Rows (3)" });
    expect(rows).toBeInTheDocument();
    const counts = within(dialog()).getByTestId("import-row-counts");
    expect(counts).toHaveTextContent("customer2");
    expect(counts).toHaveTextContent("order1");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Import" }));
    await waitFor(() => expect(deps.openLocal).toHaveBeenCalled());
    const model = vi.mocked(deps.openLocal).mock.calls[0]![0];
    expect(Object.values(model.data!.tables).map((t) => t!.rows.length)).toEqual([2, 1]);
  });

  it("adds an INSERT-only script's rows to the open schema", async () => {
    const addRows = vi.fn<NonNullable<ImportSqlDeps["addRows"]>>(() => ({ ok: true }));
    const { store, deps } = setup({ openSchema: () => startModel(), addRows }, true, {
      kind: "ready",
      model: { ...startModel(), schema: { ...startModel().schema, tables: [], foreignKeys: [] } },
      summary: empty,
      report: [],
      inserts,
    });
    await userEvent.type(textarea(), "x");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Read script" }));
    expect(await within(dialog()).findByTestId("import-rows-mode")).toBeInTheDocument();
    expect(within(dialog()).queryByRole("textbox", { name: "Schema name" })).toBeNull();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Add rows" }));
    expect(addRows).toHaveBeenCalledTimes(1);
    expect(Object.values(addRows.mock.calls[0]![0])).toHaveLength(2);
    expect(deps.createProject).not.toHaveBeenCalled();
    expect(store.getState().announcement).toBe("Added 3 rows to 2 tables.");
  });

  it("lists INSERTs for tables that exist nowhere and has nothing to add", async () => {
    setup({ openSchema: () => null }, false, {
      kind: "ready",
      model: { ...startModel(), schema: { ...startModel().schema, tables: [], foreignKeys: [] } },
      summary: empty,
      report: [],
      inserts,
    });
    await userEvent.type(textarea(), "x");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Read script" }));
    expect(
      await within(dialog()).findByText(/There's no table customer; its 2 rows on lines 7–8/),
    ).toBeInTheDocument();
    expect(within(dialog()).getByRole("button", { name: "Import" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
});
