/**
 * T071 (FR-025; contracts/editor-ui.md §2): the History tab — rows with badge, revision and time,
 * "Open", the loading, error and empty states. The expired state is in SandboxPanel.test.tsx.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Run } from "@/app/sandbox/sandboxApi";
import { RunHistory } from "@/components/sandbox/RunHistory";

const run = (id: string, revision: number, status: Run["status"], queuedAt: string): Run => ({
  id,
  projectId: "p-1",
  revision,
  status,
  failureCode: status === "failed" ? "SQL_ERROR" : null,
  limitReached: null,
  queuePosition: null,
  scriptSha256: "c".repeat(64),
  scriptBytes: 10,
  queuedAt,
  startedAt: null,
  finishedAt: null,
  expiresAt: "2026-11-13T10:00:00.000Z",
  warnings: [],
});

describe("run history", () => {
  it("lists runs newest first with badge, revision and time, each with Open", async () => {
    const onOpen = vi.fn();
    const runs = [
      run("c", 9, "running", "2026-11-12T10:02:00.000Z"),
      run("b", 8, "failed", "2026-11-12T10:01:00.000Z"),
      run("a", 7, "succeeded", "2026-11-12T10:00:00.000Z"),
    ];
    render(<RunHistory history={{ kind: "ok", runs }} onOpen={onOpen} />);
    const items = within(screen.getByRole("list", { name: "Sandbox runs" })).getAllByRole(
      "listitem",
    );
    expect(items.map((item) => item.querySelector("[data-status]")?.textContent)).toEqual([
      "Running…",
      "Failed",
      "Succeeded",
    ]);
    expect(items[0]).toHaveTextContent("Revision 9");
    expect(
      within(items[2]!).getByText(new Date("2026-11-12T10:00:00.000Z").toLocaleString()),
    ).toHaveAttribute("datetime", "2026-11-12T10:00:00.000Z");
    await userEvent.click(
      within(items[1]!).getByRole("button", { name: /^Open the run of revision 8, Failed/ }),
    );
    expect(onOpen).toHaveBeenCalledWith("b");
  });

  it("says when there are no runs", () => {
    render(<RunHistory history={{ kind: "ok", runs: [] }} onOpen={vi.fn()} />);
    expect(screen.getByText("No runs in the last 24 hours.")).toBeInTheDocument();
  });

  it("shows loading and error states", () => {
    const { rerender } = render(<RunHistory history={{ kind: "loading" }} onOpen={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading runs…");
    rerender(<RunHistory history={{ kind: "error" }} onOpen={vi.fn()} />);
    expect(screen.getByText(/couldn't be loaded/)).toBeInTheDocument();
  });
});
