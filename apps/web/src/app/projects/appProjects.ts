/**
 * The app's projects wiring (feature 004): one projects API, document source, autosave, project
 * session and dashboard store, bound to the app's editor, session and navigation.
 */
import { appNavigation } from "@/app/navigation";
import { appSession } from "@/app/session/sessionStore";
import { editorStore } from "@/app/store";
import { uiStore } from "@/app/ui";
import { createAutosave } from "./autosaveController";
import { appDocumentSource } from "./documentSource";
import { createProjectSession } from "./projectSession";
import { createAppProjectsApi } from "./projectsApi";
import { createProjectsStore } from "./projectsStore";
import { createManageStore } from "./manageStore";

export const ARCHIVED_REASON =
  "This schema is archived and read-only. Restore it to the list to edit it.";

export const appProjectsApi = createAppProjectsApi(appSession);

export const appAutosave = createAutosave({
  editor: editorStore,
  source: appDocumentSource,
  api: appProjectsApi,
});

export const appProjectSession = createProjectSession({
  api: appProjectsApi,
  editor: editorStore,
  ui: uiStore,
  source: appDocumentSource,
  autosave: appAutosave,
  navigate: (path, options) => appNavigation.getState().navigate(path, options),
});

export const appProjectsStore = createProjectsStore(appProjectsApi);

/** Feature 015: Manage schemas. */
export const appManageStore = createManageStore(appProjectsApi);

// An archived server project is read-only in the editor (FR-015, contracts/editor-ui.md §4).
appDocumentSource.subscribe((state) => {
  const archived = state.source.kind === "server" && state.source.archived;
  const reason = archived ? ARCHIVED_REASON : null;
  if (editorStore.getState().readOnlyReason !== reason) editorStore.getState().setReadOnly(reason);
});

// Signing out ends the server project in this tab: the local model stays in the editor.
appSession.subscribe((state, previous) => {
  if (previous.status === "signedIn" && state.status === "signedOut") {
    const autosave = appAutosave.getState();
    if (appDocumentSource.getState().source.kind === "server" && autosave.state.kind !== "saved") {
      appAutosave.setState({ state: { kind: "signedOut" } });
    }
  }
});
