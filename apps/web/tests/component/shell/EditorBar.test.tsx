/**
 * T022 (feature 006; FR-003, contracts/layout.md §2): the editor bar's breadcrumb, save status and
 * actions, for a server project and for a local model.
 */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAutosave } from "@/app/projects/autosaveController";
import { createDocumentSourceStore } from "@/app/projects/documentSource";
import { createEditorStore, EditorStoreProvider } from "@/app/store";
import { uiStore } from "@/app/ui";
import { EditorBar } from "@/components/shell/EditorBar";
import { createTable } from "@/domain/commands/tableCommands";
import { fakeSession, signedInAs } from "../../support/fakeSession";

function renderBar({ server, signedIn = true }: { server: boolean; signedIn?: boolean }) {
  const editor = createEditorStore();
  const source = createDocumentSourceStore();
  if (server) {
    source
      .getState()
      .setServer({ projectId: "p1", name: "Shop", baseRevision: 1, archived: false });
  }
  const autosave = createAutosave({ editor, source, api: { save: vi.fn() } });
  const onProjects = vi.fn();
  const session = fakeSession(signedIn ? signedInAs("ana@example.com") : { status: "signedOut" });
  render(
    <EditorStoreProvider store={editor}>
      <EditorBar source={source} autosave={autosave} session={session} onProjects={onProjects} />
    </EditorStoreProvider>,
  );
  return { editor, onProjects };
}

beforeEach(() => uiStore.getState().setFileName("shop.schemaforge.json"));

describe("EditorBar", () => {
  it("server project: Projects / <name>, the name marked as the current page", () => {
    renderBar({ server: true });
    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumb).getByRole("link", { name: "Projects" })).toBeInTheDocument();
    expect(within(crumb).getByTitle("Shop")).toHaveAttribute("aria-current", "page");
  });

  it("server project: the save status, History and Run in sandbox", () => {
    renderBar({ server: true });
    expect(screen.getAllByRole("status")[0]).toHaveTextContent(/Saved|Unsaved|Not saved/);
    expect(screen.getByRole("button", { name: "History" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run in sandbox" })).toBeInTheDocument();
  });

  it("local model: the file name and no server actions", () => {
    renderBar({ server: false, signedIn: false });
    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumb).queryByRole("link", { name: "Projects" })).toBeNull();
    expect(within(crumb).getByTitle("shop.schemaforge.json")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.queryByRole("button", { name: "History" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Run in sandbox" })).toBeNull();
  });

  it("local model: shows Unsaved changes once the model changes", () => {
    const { editor } = renderBar({ server: false });
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    act(() => void editor.getState().dispatch(createTable({ name: "a" })));
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("Projects leaves through onProjects, which asks about unsaved changes first", async () => {
    const { onProjects } = renderBar({ server: false });
    await userEvent.click(screen.getByRole("link", { name: "Projects" }));
    expect(onProjects).toHaveBeenCalledOnce();
  });

  it("has Undo, Redo, the validation status and Generate SQL", () => {
    renderBar({ server: false });
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Redo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Validation:/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate SQL" })).toBeInTheDocument();
  });
});
