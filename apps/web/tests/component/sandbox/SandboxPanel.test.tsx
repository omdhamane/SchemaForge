/**
 * T040 (contracts/editor-ui.md §1 – §3; FR-020 – FR-024a, FR-050, FR-051): the sandbox panel —
 * badge per status, the Result, Log and Script tabs, the refusal dialogs, the unsaved-changes
 * question and focus. The run store and controller are real; only the API is faked.
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import type { AutosaveState } from "@/app/projects/autosaveController";
import { createDocumentSourceStore } from "@/app/projects/documentSource";
import { createRunStore } from "@/app/sandbox/runStore";
import type { RunDetail, SandboxApi } from "@/app/sandbox/sandboxApi";
import { createSandboxController } from "@/app/sandbox/sandboxController";
import { createEditorStore } from "@/app/store";
import { createTable } from "@/domain/commands/tableCommands";
import { SandboxPanel, StatusBadge, TRUNCATED } from "@/components/sandbox/SandboxPanel";
import { testContext } from "../../support/domain";

const SCRIPT =
  "BEGIN;\nCREATE TABLE customer (id bigint);\nCREATE TABLE orders (x nonsense);\nCOMMIT;\n";

const detail = (status: RunDetail["status"], extra: Partial<RunDetail> = {}): RunDetail => ({
  id: "run-1",
  projectId: "p-1",
  revision: 7,
  status,
  failureCode: null,
  limitReached: null,
  queuePosition: null,
  scriptSha256: "b".repeat(64),
  scriptBytes: SCRIPT.length,
  queuedAt: "2026-11-12T10:00:00.000Z",
  startedAt: status === "queued" ? null : "2026-11-12T10:00:01.000Z",
  finishedAt: ["queued", "running"].includes(status) ? null : "2026-11-12T10:00:02.500Z",
  expiresAt: "2026-11-13T10:00:00.000Z",
  warnings: [],
  log: [],
  result: null,
  ...extra,
});

const succeeded = detail("succeeded", {
  result: {
    tables: [
      {
        schema: "public",
        name: "orders",
        columns: [
          {
            name: "id",
            position: 1,
            type: "bigint",
            nullable: false,
            default: null,
            identity: "always",
          },
          {
            name: "customer_id",
            position: 2,
            type: "bigint",
            nullable: true,
            default: null,
            identity: null,
          },
        ],
        constraints: [
          {
            name: "orders_pkey",
            kind: "primaryKey",
            columns: ["id"],
            definition: "PRIMARY KEY (id)",
            references: null,
          },
          {
            name: "orders_customer_fk",
            kind: "foreignKey",
            columns: ["customer_id"],
            definition: "FOREIGN KEY (customer_id) REFERENCES customer(id)",
            references: {
              table: "public.customer",
              columns: ["id"],
              onDelete: "cascade",
              onUpdate: "noAction",
            },
          },
        ],
        indexes: [{ name: "orders_pkey", columns: ["id"], unique: true, method: "btree" }],
      },
    ],
  },
});

const failed = detail("failed", {
  failureCode: "SQL_ERROR",
  log: [
    { at: "2026-11-12T10:00:01.000Z", kind: "timeline", message: "Started" },
    {
      at: "2026-11-12T10:00:02.000Z",
      kind: "error",
      message: 'type "nonsense" does not exist',
      hint: null,
      detail: null,
      sqlState: "42704",
      line: 3,
      column: 29,
    },
    { at: "2026-11-12T10:00:02.000Z", kind: "timeline", message: TRUNCATED },
  ],
});

function setup({
  answer = succeeded,
  dirty = false,
  api: overrides = {},
}: { answer?: RunDetail; dirty?: boolean; api?: Partial<SandboxApi> } = {}) {
  const api: SandboxApi = {
    request: vi.fn(async () => ({ kind: "queued" as const, run: detail("queued") })),
    get: vi.fn(async () => ({ kind: "ok" as const, run: answer, etag: '"1"' })),
    script: vi.fn(async () => ({ kind: "ok" as const, text: SCRIPT })),
    list: vi.fn(async () => ({ kind: "ok" as const, runs: [] })),
    cancel: vi.fn(async () => ({ kind: "ok" as const, run: detail("cancelled") })),
    ...overrides,
  };
  const runs = createRunStore(api, document);
  const editor = createEditorStore({ ids: testContext().ids });
  if (dirty) editor.getState().dispatch(createTable({ name: "customer" }));
  const source = createDocumentSourceStore();
  source.getState().setServer({ projectId: "p-1", name: "Shop", baseRevision: 7, archived: false });
  const saveNow = vi.fn(async () => {
    editor.getState().markSaved();
    source.getState().update({ baseRevision: 8 });
  });
  const autosave = createStore<AutosaveState>()(() => ({
    state: { kind: "saved", at: null },
    saveNow,
    resume: vi.fn(),
    reset: vi.fn(),
    dispose: vi.fn(),
  }));
  const controller = createSandboxController({ runs, editor, source, autosave });
  render(
    <>
      <button type="button" onClick={() => controller.getState().request()}>
        Run in sandbox
      </button>
      <SandboxPanel controller={controller} runs={runs} />
    </>,
  );
  return {
    api,
    runs,
    controller,
    saveNow,
    user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
});

const panel = () => screen.getByRole("dialog", { name: "Sandbox" });

async function runAndFinish(ctx: ReturnType<typeof setup>) {
  await ctx.user.click(screen.getByRole("button", { name: "Run in sandbox" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
}

describe("status badge", () => {
  it.each([
    [detail("queued", { queuePosition: 3 }), "Queued — position 3", "text-muted-foreground"],
    [detail("running"), "Running…", "text-link"],
    [detail("succeeded"), "Succeeded", "text-success"],
    [detail("failed"), "Failed", "text-error"],
    [detail("timedOut", { limitReached: "30 seconds" }), "Timed out — 30 seconds", "text-warning"],
    [detail("cancelled"), "Cancelled", "text-muted-foreground"],
  ])("%#: %s", (run, text, token) => {
    render(<StatusBadge run={run} />);
    const badge = screen.getByText(text);
    expect(badge).toHaveClass(token, "bg-surface");
  });
});

describe("sandbox panel", () => {
  it("runs the saved revision, shows the badge in a live region, and the result tables", async () => {
    const ctx = setup();
    await ctx.user.click(screen.getByRole("button", { name: "Run in sandbox" }));
    expect(ctx.api.request).toHaveBeenCalledWith("p-1", 7);
    expect(within(panel()).getByRole("status")).toHaveTextContent("Queued");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(within(panel()).getByRole("status")).toHaveTextContent("Succeeded");
    expect(within(panel()).getByText("Revision 7")).toBeInTheDocument();

    expect(within(panel()).getByText("Table orders, 2 columns")).toBeInTheDocument();
    const columns = within(panel()).getByRole("table", { name: "Columns of orders" });
    expect(
      within(columns)
        .getAllByRole("columnheader")
        .map((th) => th.textContent),
    ).toEqual(["Name", "Type", "Nullable", "Default", "Identity"]);
    for (const th of within(columns).getAllByRole("columnheader"))
      expect(th).toHaveAttribute("scope", "col");
    const constraints = within(panel()).getByRole("table", { name: "Constraints of orders" });
    expect(constraints).toHaveTextContent(
      "public.customer (id), on delete cascade, on update no action",
    );
    expect(within(panel()).getByRole("table", { name: "Indexes of orders" })).toHaveTextContent(
      "orders_pkey",
    );
  });

  it("says when the script created no tables", async () => {
    const ctx = setup({ answer: detail("succeeded", { result: { tables: [] } }) });
    await runAndFinish(ctx);
    expect(within(panel()).getByText("The script created no tables.")).toBeInTheDocument();
  });

  it("lists log entries with kind text, links an error's line to the Script tab, and notes truncation", async () => {
    const ctx = setup({ answer: failed });
    await runAndFinish(ctx);
    await ctx.user.click(within(panel()).getByRole("tab", { name: "Log" }));
    const log = within(panel()).getByRole("list", { name: "Run log" });
    expect(within(log).getByText("Error")).toBeInTheDocument();
    expect(within(log).getByText("SQLSTATE 42704")).toBeInTheDocument();
    expect(within(log).getByText("Log truncated at 64 KiB.")).toBeInTheDocument();

    await ctx.user.click(within(log).getByRole("button", { name: "Line 3, column 29" }));
    expect(within(panel()).getByRole("tab", { name: "Script" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await waitFor(() => expect(document.getElementById("sandbox-line-3")).toHaveFocus());
    expect(document.getElementById("sandbox-line-3")).toHaveTextContent(
      "CREATE TABLE orders (x nonsense);",
    );
  });

  it("links a failed run's first error to its log entry", async () => {
    const ctx = setup({ answer: failed });
    await runAndFinish(ctx);
    await ctx.user.click(
      within(panel()).getByRole("button", { name: 'type "nonsense" does not exist' }),
    );
    expect(within(panel()).getByRole("tab", { name: "Log" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await waitFor(() => expect(document.getElementById("sandbox-log-1")).toHaveFocus());
  });

  it("shows the script with its size and fingerprint, and copies it", async () => {
    // user-event provides the clipboard.
    const ctx = setup();
    await runAndFinish(ctx);
    await ctx.user.click(within(panel()).getByRole("tab", { name: "Script" }));
    expect(await within(panel()).findByText(`SHA-256 ${"b".repeat(64)}`)).toBeInTheDocument();
    expect(within(panel()).getByText(`${SCRIPT.length} bytes`)).toBeInTheDocument();
    await ctx.user.click(within(panel()).getByRole("button", { name: "Copy script" }));
    expect(await navigator.clipboard.readText()).toBe(SCRIPT);
    expect(await within(panel()).findByText("Copied")).toBeInTheDocument();
    expect(ctx.api.script).toHaveBeenCalledTimes(1);
  });

  it("moves between tabs with the arrow keys", async () => {
    const ctx = setup();
    await runAndFinish(ctx);
    within(panel()).getByRole("tab", { name: "Result" }).focus();
    await ctx.user.keyboard("{ArrowRight}");
    expect(within(panel()).getByRole("tab", { name: "Log" })).toHaveFocus();
    await ctx.user.keyboard("{End}");
    expect(within(panel()).getByRole("tab", { name: "History" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await ctx.user.keyboard("{Home}");
    expect(within(panel()).getByRole("tab", { name: "Result" })).toHaveFocus();
  });

  it("returns focus to the opener on Escape and stops polling", async () => {
    const ctx = setup({ answer: detail("running") });
    const opener = screen.getByRole("button", { name: "Run in sandbox" });
    await ctx.user.click(opener);
    await ctx.user.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.queryByRole("dialog", { name: "Sandbox" })).not.toBeInTheDocument();
    const calls = vi.mocked(ctx.api.get).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(vi.mocked(ctx.api.get).mock.calls.length).toBe(calls);
  });
});

describe("refusals", () => {
  it.each([
    [
      "MODEL_INVALID",
      422,
      "Can't run this revision",
      "This revision has errors. Fix them before running it.",
    ],
    [
      "SANDBOX_UNAVAILABLE",
      503,
      "The sandbox can't run this now",
      "The sandbox can't prepare this run right now. Try again later.",
    ],
    [
      "PROJECT_ARCHIVED",
      409,
      "This project is archived",
      "Restore the project to run it in the sandbox.",
    ],
  ])("%s is a dialog, and nothing is polled", async (code, _status, title, message) => {
    const ctx = setup({
      api: {
        request: vi.fn(async () => ({
          kind: "refused" as const,
          code,
          message: "server text",
          ...(code === "MODEL_INVALID"
            ? {
                issues: [
                  {
                    code: "SF-V001",
                    severity: "error" as const,
                    targetKind: "table" as const,
                    targetId: "t",
                    tableId: null,
                    message: "Table name is empty.",
                  },
                ],
              }
            : {}),
        })),
      },
    });
    const opener = screen.getByRole("button", { name: "Run in sandbox" });
    await ctx.user.click(opener);
    const dialog = await screen.findByRole("alertdialog", { name: title });
    expect(dialog).toHaveTextContent(message);
    if (code === "MODEL_INVALID")
      expect(within(dialog).getByRole("list", { name: "Issues" })).toHaveTextContent(
        "Table name is empty.",
      );
    expect(screen.queryByRole("dialog", { name: "Sandbox" })).not.toBeInTheDocument();
    await ctx.user.click(within(dialog).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(opener).toHaveFocus());
    expect(ctx.api.get).not.toHaveBeenCalled();
  });
});

describe("unsaved changes", () => {
  it("asks first, with Save and run focused; Save and run saves, then runs the new revision", async () => {
    const ctx = setup({ dirty: true });
    await ctx.user.click(screen.getByRole("button", { name: "Run in sandbox" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Run the saved revision?" });
    expect(dialog).toHaveTextContent(
      "Your latest changes aren't saved. The sandbox runs the last saved revision.",
    );
    const buttons = within(dialog)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(buttons).toEqual(["Save and run", "Run saved revision", "Cancel"]);
    expect(within(dialog).getByRole("button", { name: "Save and run" })).toHaveFocus();
    expect(ctx.api.request).not.toHaveBeenCalled();

    await ctx.user.click(within(dialog).getByRole("button", { name: "Save and run" }));
    expect(ctx.saveNow).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(ctx.api.request).toHaveBeenCalledWith("p-1", 8));
  });

  it("Run saved revision runs without saving", async () => {
    const ctx = setup({ dirty: true });
    await ctx.user.click(screen.getByRole("button", { name: "Run in sandbox" }));
    await ctx.user.click(await screen.findByRole("button", { name: "Run saved revision" }));
    expect(ctx.saveNow).not.toHaveBeenCalled();
    await waitFor(() => expect(ctx.api.request).toHaveBeenCalledWith("p-1", 7));
  });

  it("Cancel runs nothing and returns focus", async () => {
    const ctx = setup({ dirty: true });
    const opener = screen.getByRole("button", { name: "Run in sandbox" });
    await ctx.user.click(opener);
    await ctx.user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(opener).toHaveFocus());
    expect(ctx.api.request).not.toHaveBeenCalled();
    expect(ctx.saveNow).not.toHaveBeenCalled();
  });
});

describe("cancel and quotas", () => {
  it("offers Cancel run while queued or running, and shows the cancelled run", async () => {
    const ctx = setup({ answer: detail("cancelled") });
    await ctx.user.click(screen.getByRole("button", { name: "Run in sandbox" }));
    await ctx.user.click(within(panel()).getByRole("button", { name: "Cancel run" }));
    expect(ctx.api.cancel).toHaveBeenCalledWith("p-1", "run-1");
    expect(within(panel()).getByRole("status")).toHaveTextContent("Cancelled");
    expect(within(panel()).queryByRole("button", { name: "Cancel run" })).not.toBeInTheDocument();
  });

  it("shows the queue position while queued", async () => {
    const ctx = setup({
      api: {
        request: vi.fn(async () => ({
          kind: "queued" as const,
          run: detail("queued", { queuePosition: 3 }),
        })),
      },
      answer: detail("queued", { queuePosition: 2 }),
    });
    await ctx.user.click(screen.getByRole("button", { name: "Run in sandbox" }));
    expect(within(panel()).getByRole("status")).toHaveTextContent("Queued — position 3");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(within(panel()).getByRole("status")).toHaveTextContent("Queued — position 2");
  });

  it.each([
    ["RUN_QUOTA", "You already have a run in progress.", "You can't start a run yet"],
    ["RUN_QUOTA", "You can start another run in 12 minutes.", "You can't start a run yet"],
    ["SANDBOX_BUSY", "The sandbox is busy. Try again in 60 seconds.", "The sandbox is busy"],
  ])("%s: %s", async (code, message, title) => {
    const ctx = setup({
      api: {
        request: vi.fn(async () => ({
          kind: "refused" as const,
          code,
          message,
          retryAfterSeconds: 60,
        })),
      },
    });
    await ctx.user.click(screen.getByRole("button", { name: "Run in sandbox" }));
    const dialog = await screen.findByRole("alertdialog", { name: title });
    expect(dialog).toHaveTextContent(message);
    expect(ctx.api.get).not.toHaveBeenCalled();
  });
});

describe("history", () => {
  it("Sandbox runs… opens the History tab; Open loads a run; an expired one says so", async () => {
    const older = detail("succeeded", { id: "run-0", revision: 6 });
    const ctx = setup({
      api: {
        list: vi.fn(async () => ({ kind: "ok" as const, runs: [detail("failed"), older] })),
        get: vi.fn(async (_p: string, runId: string) =>
          runId === "run-0" ? { kind: "ok" as const, run: older } : { kind: "expired" as const },
        ),
      },
    });
    act(() => ctx.controller.getState().openHistory());
    const list = await within(panel()).findByRole("list", { name: "Sandbox runs" });
    expect(within(panel()).getByRole("tab", { name: "History" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);

    await ctx.user.click(within(list).getByRole("button", { name: /^Open the run of revision 6/ }));
    expect(await within(panel()).findByText("Revision 6")).toBeInTheDocument();
    expect(within(panel()).getByRole("status")).toHaveTextContent("Succeeded");

    await ctx.user.click(within(panel()).getByRole("tab", { name: "History" }));
    const again = await within(panel()).findByRole("list", { name: "Sandbox runs" });
    await ctx.user.click(
      within(again).getByRole("button", { name: /^Open the run of revision 7/ }),
    );
    expect(
      await screen.findByRole("alertdialog", { name: "This run has expired" }),
    ).toBeInTheDocument();
  });
});
