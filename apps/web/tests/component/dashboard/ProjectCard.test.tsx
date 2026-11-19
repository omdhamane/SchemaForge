/**
 * T038 (feature 006; FR-030, FR-031): a project card: the name link, "Edited <relative>" with the
 * exact time, the revision, and the actions menu.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "@/app/projects/projectsApi";
import {
  ProjectCard,
  relativeTime,
  type ProjectCardActions,
} from "@/components/dashboard/ProjectCard";

const project: Project = {
  id: "p1",
  name: "Shop",
  archived: false,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-12T09:00:00Z",
  latestRevision: 7,
};
const NOW = Date.parse("2026-11-12T12:00:00Z");

function renderCard(archived = false) {
  const actions: ProjectCardActions = {
    open: vi.fn(),
    rename: vi.fn(),
    duplicate: vi.fn(),
    archive: vi.fn(),
    restore: vi.fn(),
  };
  render(
    <ul>
      <ProjectCard project={project} now={NOW} archived={archived} actions={actions} />
    </ul>,
  );
  return actions;
}

describe("ProjectCard", () => {
  it("links the name to the project", async () => {
    const actions = renderCard();
    const link = screen.getByRole("link", { name: "Shop" });
    expect(link).toHaveAttribute("href", "/projects/p1");
    await userEvent.click(link);
    expect(actions.open).toHaveBeenCalledWith(project);
  });

  it("shows when it was edited, with the exact time, and the revision", () => {
    renderCard();
    const time = screen.getByText("3 h ago");
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("datetime", "2026-11-12T09:00:00Z");
    expect(time).toHaveAttribute("title", new Date(project.updatedAt).toLocaleString());
    expect(time.parentElement).toHaveTextContent(/^Edited 3 h ago$/);
    expect(screen.getByText("Revision 7")).toBeInTheDocument();
  });

  it("offers rename, duplicate and archive", async () => {
    const actions = renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Shop" }));
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((i) => i.textContent),
    ).toEqual(["Open", "Rename", "Duplicate", "Archive"]);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Archive" }));
    expect(actions.archive).toHaveBeenCalledWith(project);
  });

  it("offers restore in the Archived view", async () => {
    const actions = renderCard(true);
    await userEvent.click(screen.getByRole("button", { name: "Actions for Shop" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Restore to list" }));
    expect(actions.restore).toHaveBeenCalledWith(project);
  });
});

describe("relativeTime", () => {
  it.each([
    ["2026-11-12T11:59:30Z", "just now"],
    ["2026-11-12T11:30:00Z", "30 min ago"],
    ["2026-11-12T07:00:00Z", "5 h ago"],
    ["2026-11-10T12:00:00Z", "2 days ago"],
  ])("%s → %s", (iso, text) => {
    expect(relativeTime(iso, NOW)).toBe(text);
  });
});
