/**
 * T030 (FR-007; contracts/editor-ui.md §1): the route table, titles, history handling and the
 * `next` rule of the sign-in page.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createNavigation,
  matchRoute,
  routeTitle,
  safeNext,
  type Navigation,
} from "@/app/navigation";

describe("matchRoute", () => {
  it.each([
    ["/", "", { name: "home" }],
    ["/editor", "", { name: "editor" }],
    ["/sign-in", "", { name: "signIn", next: null }],
    ["/sign-in", "?next=%2Fprojects%2Fabc-123", { name: "signIn", next: "/projects/abc-123" }],
    ["/sign-up", "", { name: "signUp" }],
    [
      "/projects/0196f0a0-0000-7000-8000-000000000001",
      "",
      { name: "project", projectId: "0196f0a0-0000-7000-8000-000000000001" },
    ],
    ["/projects/", "", { name: "notFound" }],
    ["/projects/a/b", "", { name: "notFound" }],
    ["/projects/abc-123/worksheet", "", { name: "worksheet", projectId: "abc-123" }],
    ["/projects/abc-123/worksheet/x", "", { name: "notFound" }],
    ["/elsewhere", "", { name: "notFound" }],
    ["/editor/", "", { name: "notFound" }],
  ])("%s%s → %j", (pathname, search, route) => {
    expect(matchRoute(pathname, search)).toEqual(route);
  });
});

describe("safeNext", () => {
  it("accepts only a same-origin project path", () => {
    expect(safeNext("/projects/abc-123")).toBe("/projects/abc-123");
    expect(safeNext("/projects/abc-123/worksheet")).toBe("/projects/abc-123/worksheet");
  });

  it.each([
    "//evil.example/projects/x",
    "https://evil.example/projects/x",
    "/sign-in",
    "/projects/x/../../evil",
    "/projects/a b",
    "javascript:alert(1)",
    "",
    null,
  ])("refuses %j", (value) => {
    expect(safeNext(value)).toBeNull();
  });
});

describe("routeTitle", () => {
  it.each([
    [{ name: "home" }, false, "SchemaForge"],
    [{ name: "home" }, true, "Schemas — SchemaForge"],
    [{ name: "editor" }, true, "SchemaForge"],
    [{ name: "signIn", next: null }, false, "Sign in — SchemaForge"],
    [{ name: "signUp" }, false, "Create account — SchemaForge"],
    [{ name: "notFound" }, false, "Page not found — SchemaForge"],
  ] as const)("%j (signed in: %s) → %s", (route, signedIn, title) => {
    expect(routeTitle(route, { signedIn })).toBe(title);
  });

  it("uses the project name for a project route", () => {
    expect(
      routeTitle({ name: "project", projectId: "x" }, { signedIn: true, projectName: "Shop" }),
    ).toBe("Shop — SchemaForge");
  });
});

describe("createNavigation", () => {
  let navigation: Navigation;

  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    navigation = createNavigation(window);
  });

  afterEach(() => {
    navigation.dispose();
    window.history.replaceState(null, "", "/");
  });

  it("starts at the current location", () => {
    expect(navigation.getState().route).toEqual({ name: "home" });
  });

  it("navigate pushes a history entry and updates the route", () => {
    const before = window.history.length;
    navigation.getState().navigate("/editor");
    expect(window.location.pathname).toBe("/editor");
    expect(window.history.length).toBe(before + 1);
    expect(navigation.getState().route).toEqual({ name: "editor" });
  });

  it("navigate with replace changes the location without a new entry", () => {
    const before = window.history.length;
    navigation.getState().navigate("/sign-up", { replace: true });
    expect(window.history.length).toBe(before);
    expect(navigation.getState().route).toEqual({ name: "signUp" });
  });

  it("follows the browser's back and forward (popstate)", () => {
    window.history.pushState(null, "", "/sign-in");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(navigation.getState().route).toEqual({ name: "signIn", next: null });
  });

  it("refuses to navigate to another origin", () => {
    navigation.getState().navigate("https://evil.example/");
    expect(window.location.origin).not.toBe("https://evil.example");
    expect(navigation.getState().route).toEqual({ name: "home" });
  });
});
