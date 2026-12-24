/**
 * Feature 015 (US3; FR-006): "Search schemas" is an ARIA 1.2 combobox with at most 8 options,
 * arrow keys, Enter, Esc, a "no results" state and "Show all".
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "@/app/projects/projectsApi";
import { SchemaSearch } from "@/components/dashboard/SchemaSearch";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const make = (n: number): Project[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    name: `Shop ${i}`,
    archived: false,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-23T11:00:00Z",
    latestRevision: 1,
  }));

function Harness({
  all,
  onOpen,
  onShowAll,
}: {
  all: Project[];
  onOpen(p: Project): void;
  onShowAll(): void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const results = q ? all.filter((p) => p.name.toLowerCase().includes(q)) : all;
  return (
    <SchemaSearch
      query={query}
      results={results}
      now={NOW}
      onQueryChange={setQuery}
      onOpen={onOpen}
      onShowAll={onShowAll}
    />
  );
}

function setup(count: number) {
  const onOpen = vi.fn();
  const onShowAll = vi.fn();
  render(<Harness all={make(count)} onOpen={onOpen} onShowAll={onShowAll} />);
  const input = screen.getByRole("combobox", { name: "Search schemas" });
  return { input, onOpen, onShowAll };
}

describe("SchemaSearch", () => {
  it("is closed until the user types, then lists up to 8 matches and Show all", async () => {
    const { input } = setup(12);
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await userEvent.type(input, "shop");
    expect(input).toHaveAttribute("aria-expanded", "true");
    const listbox = screen.getByRole("listbox", { name: "Matching schemas" });
    expect(input).toHaveAttribute("aria-controls", listbox.id);
    const options = within(listbox).getAllByRole("option");
    expect(options).toHaveLength(9);
    expect(options[8]).toHaveTextContent("Show all 12 schemas");
  });

  it("moves the active option with the arrow keys and opens it with Enter", async () => {
    const { input, onOpen } = setup(3);
    await userEvent.type(input, "shop");
    expect(input).not.toHaveAttribute("aria-activedescendant");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    const options = screen.getAllByRole("option");
    expect(input).toHaveAttribute("aria-activedescendant", options[1]!.id);
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowUp}{ArrowUp}");
    expect(input).toHaveAttribute("aria-activedescendant", options[2]!.id);
    await userEvent.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "p2" }));
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).toHaveFocus();
  });

  it("closes with Esc and keeps the text", async () => {
    const { input } = setup(3);
    await userEvent.type(input, "shop");
    await userEvent.keyboard("{Escape}");
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).toHaveValue("shop");
    await userEvent.keyboard("{ArrowDown}");
    expect(input).toHaveAttribute("aria-expanded", "true");
  });

  it('says "No schemas match" when nothing matches', async () => {
    const { input } = setup(3);
    await userEvent.type(input, "zzz");
    const option = within(screen.getByRole("listbox")).getByRole("option");
    expect(option).toHaveTextContent("No schemas match");
    expect(option).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(input).not.toHaveAttribute("aria-activedescendant");
  });

  it("Show all closes the list and hands over to the grid", async () => {
    const { input, onShowAll, onOpen } = setup(10);
    await userEvent.type(input, "shop");
    await userEvent.click(screen.getByRole("option", { name: "Show all 10 schemas" }));
    expect(onShowAll).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(input).toHaveAttribute("aria-expanded", "false");
  });

  it("opens a match on click", async () => {
    const { input, onOpen } = setup(3);
    await userEvent.type(input, "shop 1");
    await userEvent.click(screen.getByRole("option", { name: /Shop 1/ }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }));
  });
});
