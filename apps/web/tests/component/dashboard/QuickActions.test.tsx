/**
 * T038 (feature 006; FR-035, Q4): the quick actions, with "Continue <name>" only when a recent
 * project exists.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "@/app/projects/projectsApi";
import { QuickActions } from "@/components/dashboard/QuickActions";

const shop: Project = {
  id: "p1",
  name: "Shop",
  archived: false,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-12T09:00:00Z",
  latestRevision: 1,
};

function renderActions(recent: Project | null) {
  const props = {
    onNew: vi.fn(),
    onImport: vi.fn(),
    onOpenLocal: vi.fn(),
    onContinue: vi.fn(),
  };
  render(<QuickActions recent={recent} {...props} />);
  return props;
}

describe("QuickActions", () => {
  it("New project, Import file and Open local file, without Continue when nothing is recent", async () => {
    const props = renderActions(null);
    await userEvent.click(screen.getByRole("button", { name: /New project/ }));
    await userEvent.click(screen.getByRole("button", { name: /Import file/ }));
    await userEvent.click(screen.getByRole("button", { name: /Open local file/ }));
    expect(props.onNew).toHaveBeenCalled();
    expect(props.onImport).toHaveBeenCalled();
    expect(props.onOpenLocal).toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: /^Continue/ })).toBeNull();
  });

  it("Continue <name> first when a recent project exists", async () => {
    const props = renderActions(shop);
    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveAccessibleName(/^Continue Shop/);
    expect(links[0]).toHaveAttribute("href", "/projects/p1");
    await userEvent.click(links[0]!);
    expect(props.onContinue).toHaveBeenCalledWith(shop);
  });

  it("Import SQL opens the dialog when offered (feature 007, T031)", async () => {
    const onImportSql = vi.fn();
    render(
      <QuickActions
        recent={null}
        onNew={vi.fn()}
        onImport={vi.fn()}
        onOpenLocal={vi.fn()}
        onContinue={vi.fn()}
        onImportSql={onImportSql}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /Import SQL/ }));
    expect(onImportSql).toHaveBeenCalledOnce();
  });
});
