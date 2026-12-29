/**
 * The editor's routes (feature 004, T031; FR-007, research R12, contracts/editor-ui.md §1).
 *
 * A small router on the History API, with no dependency: five static routes and one parameter.
 * Paths are matched exactly; anything else is "not found". The sign-in page's `next` parameter is
 * honoured only for a same-origin project path, so it can't be used to send a user elsewhere.
 */
import { createStore, type StoreApi } from "zustand/vanilla";

export type Route =
  | { name: "home" }
  | { name: "manage" }
  | { name: "editor" }
  | { name: "signIn"; next: string | null }
  | { name: "signUp" }
  | { name: "project"; projectId: string }
  | { name: "worksheet"; projectId: string }
  | { name: "notFound" };

const PROJECT_ID = "[A-Za-z0-9-]{1,64}";
const PROJECT_PATH = new RegExp(`^/projects/(${PROJECT_ID})$`);
/** Feature 019: the full-page SQL Worksheet of a project. */
const WORKSHEET_PATH = new RegExp(`^/projects/(${PROJECT_ID})/worksheet$`);

/** The SQL Worksheet's path for a project (feature 019). */
export const worksheetPath = (projectId: string) =>
  `/projects/${encodeURIComponent(projectId)}/worksheet`;

/** `value` if it is a same-origin `/projects/<id>` (or its worksheet) path, else null. */
export function safeNext(value: string | null | undefined): string | null {
  return value && (PROJECT_PATH.test(value) || WORKSHEET_PATH.test(value)) ? value : null;
}

export function matchRoute(pathname: string, search: string): Route {
  switch (pathname) {
    case "/":
      return { name: "home" };
    case "/editor":
      return { name: "editor" };
    case "/schemas":
      return { name: "manage" };
    case "/sign-in":
      return { name: "signIn", next: safeNext(new URLSearchParams(search).get("next")) };
    case "/sign-up":
      return { name: "signUp" };
  }
  const project = PROJECT_PATH.exec(pathname);
  if (project?.[1]) return { name: "project", projectId: project[1] };
  const worksheet = WORKSHEET_PATH.exec(pathname);
  return worksheet?.[1] ? { name: "worksheet", projectId: worksheet[1] } : { name: "notFound" };
}

const SUFFIX = "SchemaForge";

export function routeTitle(
  route: Route,
  context: { signedIn: boolean; projectName?: string | undefined },
): string {
  switch (route.name) {
    case "home":
      return context.signedIn ? `Schemas — ${SUFFIX}` : SUFFIX;
    case "editor":
      return SUFFIX;
    case "manage":
      return `Manage schemas — ${SUFFIX}`;
    case "signIn":
      return `Sign in — ${SUFFIX}`;
    case "signUp":
      return `Create account — ${SUFFIX}`;
    case "project":
      return context.projectName ? `${context.projectName} — ${SUFFIX}` : SUFFIX;
    case "worksheet":
      return context.projectName
        ? `SQL Worksheet · ${context.projectName} — ${SUFFIX}`
        : `SQL Worksheet — ${SUFFIX}`;
    case "notFound":
      return `Page not found — ${SUFFIX}`;
  }
}

export interface NavigationState {
  route: Route;
  /** Goes to a same-origin path; other origins are ignored. */
  navigate(path: string, options?: { replace?: boolean }): void;
}

export type Navigation = StoreApi<NavigationState> & { dispose(): void };

export function createNavigation(win: Window): Navigation {
  const current = () => matchRoute(win.location.pathname, win.location.search);
  const store = createStore<NavigationState>()((set) => ({
    route: current(),
    navigate(path, options) {
      const target = new URL(path, win.location.origin);
      if (target.origin !== win.location.origin) return;
      const url = `${target.pathname}${target.search}${target.hash}`;
      if (options?.replace) win.history.replaceState(null, "", url);
      else win.history.pushState(null, "", url);
      set({ route: current() });
    },
  }));
  const onPopState = () => store.setState({ route: current() });
  win.addEventListener("popstate", onPopState);
  return Object.assign(store, {
    dispose: () => win.removeEventListener("popstate", onPopState),
  });
}

/** The app's navigation, bound to the page. */
export const appNavigation: Navigation = createNavigation(window);
