/**
 * T006 (feature 006; FR-007 – FR-009, contracts/layout.md §5 – §6): the shared empty and loading
 * states.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FolderOpen } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { EmptyState } from "@/components/common/EmptyState";
import { IconTile } from "@/components/common/IconTile";
import { Skeleton, SkeletonCards } from "@/components/common/Skeleton";

describe("EmptyState", () => {
  it("shows an icon tile, a heading at the given level, a sentence and up to two actions", async () => {
    const first = vi.fn();
    const second = vi.fn();
    render(
      <EmptyState
        icon={<FolderOpen />}
        heading="No projects yet"
        headingLevel={2}
        actions={[
          { label: "New project", onClick: first },
          { label: "Import file", onClick: second },
        ]}
      >
        A project keeps your model and its saved revisions.
      </EmptyState>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "No projects yet" })).toBeInTheDocument();
    expect(
      screen.getByText("A project keeps your model and its saved revisions."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "New project" }));
    await userEvent.click(screen.getByRole("button", { name: "Import file" }));
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
    expect(document.querySelector("[data-slot=icon-tile]")).toHaveAttribute("aria-hidden", "true");
  });

  it("renders at most two actions", () => {
    render(
      <EmptyState
        heading="x"
        actions={[
          { label: "a", onClick: vi.fn() },
          { label: "b", onClick: vi.fn() },
          { label: "c", onClick: vi.fn() },
        ]}
      />,
    );
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("defaults to a level-3 heading", () => {
    render(<EmptyState heading="Nothing archived" />);
    expect(screen.getByRole("heading", { level: 3, name: "Nothing archived" })).toBeInTheDocument();
  });
});

describe("Skeleton", () => {
  it("is hidden from assistive technology and has one status message", () => {
    render(<SkeletonCards count={3} label="Loading projects…" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading projects…");
    const blocks = document.querySelectorAll("[data-slot=skeleton]");
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    for (const block of blocks) expect(block.closest("[aria-hidden=true]")).not.toBeNull();
  });

  it("animates only when motion is allowed (motion-safe)", () => {
    render(<Skeleton className="h-4 w-20" />);
    const block = document.querySelector("[data-slot=skeleton]")!;
    expect(block.className).toMatch(/\bmotion-safe:animate-pulse\b/);
    expect(block.className).not.toMatch(/(^|\s)animate-pulse\b/);
  });
});

describe("IconTile", () => {
  it("is decorative", () => {
    render(<IconTile icon={<FolderOpen />} />);
    expect(document.querySelector("[data-slot=icon-tile]")).toHaveAttribute("aria-hidden", "true");
  });
});
