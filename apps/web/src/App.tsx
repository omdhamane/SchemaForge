/**
 * Application root: the route switch (feature 004), the editor shell and its global
 * keyboard-shortcut listener (FR-090).
 */
import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { commandRegistry } from "@/app/commands";
import { createFileService } from "@/app/fileService/fileService";
import { appNavigation, routeTitle } from "@/app/navigation";
import { appSession } from "@/app/session/sessionStore";
import { registerAppCommands } from "@/app/registerAppCommands";
import { createFocusIssue } from "@/app/focusIssue";
import { createFileActions } from "@/app/registerFileCommands";
import { requestSql } from "@/app/sqlExport/requestSql";
import { appSqlExportStore } from "@/app/sqlExport/store";
import { createUnsavedGuard } from "@/app/unsavedGuard";
import { settingsStore } from "@/app/settings";
import { createShortcutDispatcher } from "@/app/shortcuts";
import { editorStore } from "@/app/store";
import { uiStore } from "@/app/ui";
import { CommandPalette } from "@/components/CommandPalette";
import { ConfirmDeleteDialog } from "@/components/dialogs/ConfirmDeleteDialog";
import { CreateRelationshipDialog } from "@/components/dialogs/CreateRelationshipDialog";
import { MessageDialog } from "@/components/dialogs/MessageDialog";
import { SqlExportDialog } from "@/components/dialogs/SqlExportDialog";
import { ShortcutsDialog } from "@/components/dialogs/ShortcutsDialog";
import { UnsavedChangesDialog } from "@/components/dialogs/UnsavedChangesDialog";
import { SignInPage, SignUpPage } from "@/components/auth/AuthPages";
import { NotFoundPage } from "@/components/pages/NotFoundPage";
import { ProjectsHome } from "@/components/pages/ProjectsHome";
import { AppShell } from "@/components/shell/AppShell";

// Registered once at module load, before the first render, so controls know which commands exist.
const unsavedGuard = createUnsavedGuard(editorStore, uiStore);
const sqlExportStore = appSqlExportStore({
  getModel: () => editorStore.getState().model,
  getFileName: () => uiStore.getState().fileName,
  request: (model) => requestSql(model),
});
const focusIssue = createFocusIssue(editorStore, uiStore);
registerAppCommands({
  registry: commandRegistry,
  editor: editorStore,
  ui: uiStore,
  settings: settingsStore,
  fileActions: createFileActions({
    editor: editorStore,
    ui: uiStore,
    files: createFileService(window),
    confirmDiscard: unsavedGuard.confirmDiscard,
  }),
  sqlExport: { generate: () => sqlExportStore.getState().generate() },
});

const dispatcher = createShortcutDispatcher({ registry: commandRegistry, settings: settingsStore });

/** The editor with its dialogs and keyboard shortcuts (MVP 1, unchanged). */
function EditorApp() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      dispatcher.handleKeyDown(event);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <>
      <AppShell />
      <ConfirmDeleteDialog />
      <CreateRelationshipDialog />
      <UnsavedChangesDialog />
      <MessageDialog />
      <ShortcutsDialog />
      <SqlExportDialog
        store={sqlExportStore}
        onActivateIssue={(issue) => {
          sqlExportStore.getState().closeForIssue();
          void focusIssue(issue);
        }}
      />
      <CommandPalette />
    </>
  );
}

/** How long the first session check may show a neutral loading view (contracts/editor-ui.md §1). */
const SESSION_CHECK_MS = 3000;

/**
 * The route switch (feature 004, T031, T047; contracts/editor-ui.md §1). Signed out, `/` and
 * `/editor` show the MVP 1 editor unchanged; signed in, `/` is the projects page.
 */
export function App() {
  const route = useStore(appNavigation, (state) => state.route);
  const navigate = useStore(appNavigation, (state) => state.navigate);
  const status = useStore(appSession, (state) => state.status);
  const [checkTimedOut, setCheckTimedOut] = useState(false);
  const signedIn = status === "signedIn";
  // After 3 s the app goes on as signed out, even if the first check hasn't answered yet.
  const effective = status === "unknown" && checkTimedOut ? "signedOut" : status;

  useEffect(() => unsavedGuard.installBeforeUnload(window), []);
  useEffect(() => {
    void appSession.getState().start();
    const timeout = setTimeout(() => setCheckTimedOut(true), SESSION_CHECK_MS);
    return () => clearTimeout(timeout);
  }, []);
  useEffect(() => {
    document.title = routeTitle(route, { signedIn });
  }, [route, signedIn]);

  const redirect = (path: string) => {
    queueMicrotask(() => navigate(path, { replace: true }));
    return null;
  };

  // The editor never waits for the session check: signed out (and while checking), `/` and
  // `/editor` are the MVP 1 editor, so its shortcuts work from the first key press (SC-008).
  if (effective === "unknown" && (route.name === "home" || route.name === "editor")) {
    return <EditorApp />;
  }

  if (effective === "unknown") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-screen items-center justify-center bg-canvas text-sm text-muted-foreground"
      >
        Loading SchemaForge…
      </div>
    );
  }

  switch (route.name) {
    case "home":
      return signedIn ? (
        <ProjectsHome session={appSession} navigate={(path) => navigate(path)} />
      ) : (
        <EditorApp />
      );
    case "editor":
      return <EditorApp />;
    case "signIn":
      return signedIn ? (
        redirect(route.next ?? "/")
      ) : (
        <SignInPage
          onSubmit={(email, password) => appSession.getState().signIn(email, password)}
          onDone={() => navigate(route.next ?? "/", { replace: true })}
          onSwitch={() => navigate("/sign-up")}
        />
      );
    case "signUp":
      return signedIn ? (
        redirect("/")
      ) : (
        <SignUpPage
          onSubmit={(email, password) => appSession.getState().signUp(email, password)}
          onDone={() => navigate("/", { replace: true })}
          onSwitch={() => navigate("/sign-in")}
        />
      );
    case "project":
      if (!signedIn) {
        return redirect(`/sign-in?next=${encodeURIComponent(`/projects/${route.projectId}`)}`);
      }
      // Opening server projects arrives with the dashboard (US2); until then no project exists.
      return (
        <NotFoundPage
          title="Project not found"
          message="This project doesn't exist, or it isn't yours."
          linkLabel="Back to projects"
          onHome={() => navigate("/")}
        />
      );
    default:
      return <NotFoundPage onHome={() => navigate("/")} />;
  }
}
