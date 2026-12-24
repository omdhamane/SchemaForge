/**
 * T021 (feature 006; FR-001, FR-004, FR-005, contracts/layout.md §1): the one header on every
 * route: the decorative gold mark, "Projects" marked current on the dashboard, Help first on the
 * right everywhere, and the account controls.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SessionState } from "@/app/session/sessionStore";
import { AppHeader, type HeaderVariant } from "@/components/shell/AppHeader";
import { fakeSession, signedInAs } from "../../support/fakeSession";

function renderHeader(
  variant: HeaderVariant,
  state: Partial<SessionState> = signedInAs("ana@example.com"),
) {
  const navigate = vi.fn();
  const onProjects = vi.fn();
  render(
    <AppHeader
      variant={variant}
      session={fakeSession(state)}
      navigate={navigate}
      onProjects={variant === "editor" ? onProjects : undefined}
    />,
  );
  return { banner: screen.getByRole("banner"), navigate, onProjects };
}

describe("AppHeader", () => {
  it("shows the EVERSANA logo as decoration next to the product name", () => {
    const { banner } = renderHeader("dashboard");
    expect(within(banner).getByTestId("eversana-logo")).toHaveAttribute("aria-hidden", "true");
    expect(within(banner).getByRole("link", { name: "SchemaForge home" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(banner.className).toMatch(/\bbg-header\b/);
  });

  it("names the editor with its h1, which links home", () => {
    renderHeader("editor");
    const heading = screen.getByRole("heading", { level: 1, name: "SchemaForge home" });
    expect(within(heading).getByRole("link")).toHaveAttribute("href", "/");
  });

  it("the home link leaves the editor through onProjects when signed in", async () => {
    const { banner, onProjects, navigate } = renderHeader("editor");
    await userEvent.click(within(banner).getByRole("link", { name: "SchemaForge home" }));
    expect(onProjects).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("the home link navigates to / elsewhere, and signed out in the editor", async () => {
    const dashboard = renderHeader("dashboard");
    await userEvent.click(within(dashboard.banner).getByRole("link", { name: "SchemaForge home" }));
    expect(dashboard.navigate).toHaveBeenCalledWith("/");
    cleanup();
    const editor = renderHeader("editor", { status: "signedOut" });
    await userEvent.click(within(editor.banner).getByRole("link", { name: "SchemaForge home" }));
    expect(editor.navigate).toHaveBeenCalledWith("/");
    expect(editor.onProjects).not.toHaveBeenCalled();
  });

  it("marks Projects as the current page on the dashboard", () => {
    const { banner } = renderHeader("dashboard");
    const nav = within(banner).getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Schemas" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("leaves the editor through onProjects (which asks about unsaved changes)", async () => {
    const { banner, onProjects, navigate } = renderHeader("editor");
    const nav = within(banner).getByRole("navigation", { name: "Main" });
    const projects = within(nav).getByRole("link", { name: "Schemas" });
    expect(projects).not.toHaveAttribute("aria-current");
    await userEvent.click(projects);
    expect(onProjects).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
  });

  it.each<[HeaderVariant, string]>([
    ["editor", "Keyboard shortcuts"],
    ["dashboard", "Help"],
    ["auth", "Help"],
    ["notFound", "Help"],
  ])("puts help first on the right (%s)", (variant, name) => {
    const { banner } = renderHeader(variant);
    const help = within(banner).getByRole("button", { name });
    const right = help.parentElement!;
    expect(right.firstElementChild).toBe(help);
    expect(within(right).getByRole("button", { name: /^Account:/ })).toBeInTheDocument();
  });

  it("opens the help dialog outside the editor", async () => {
    const { banner } = renderHeader("auth", { status: "signedOut" });
    await userEvent.click(within(banner).getByRole("button", { name: "Help" }));
    expect(screen.getByRole("dialog", { name: "Help" })).toBeInTheDocument();
  });

  it("signed in: the account menu", () => {
    renderHeader("dashboard");
    expect(screen.getByRole("button", { name: "Account: ana@example.com" })).toBeInTheDocument();
  });

  it("signed out: Sign in and Sign up, no main navigation, and the name links home", () => {
    const { banner } = renderHeader("auth", { status: "signedOut" });
    expect(within(banner).getByRole("link", { name: "Sign in" })).toBeInTheDocument();
    expect(within(banner).getByRole("link", { name: "Sign up" })).toBeInTheDocument();
    expect(within(banner).queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(within(banner).getByRole("link", { name: "SchemaForge home" })).toHaveAttribute(
      "href",
      "/",
    );
  });
});
