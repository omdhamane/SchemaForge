/**
 * Application root: the route switch (feature 004), the editor shell and its global
 * keyboard-shortcut listener (FR-090).
 */
import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { commandRegistry } from "@/app/commands";
import { createFileService } from "@/app/fileService/fileService";
import { recordRecent } from "@/app/dashboard/recentProjects";
import { appNavigation, routeTitle, worksheetPath } from "@/app/navigation";
import {
  appAutosave,
  appProjectSession,
  appProjectsApi,
  appProjectsStore,
  appManageStore,
} from "@/app/projects/appProjects";
import { appDocumentSource } from "@/app/projects/documentSource";
import type { OpenResult } from "@/app/projects/projectSession";
import { appSession } from "@/app/session/sessionStore";
import { registerAppCommands } from "@/app/registerAppCommands";
import { createRunStore } from "@/app/sandbox/runStore";
import { createAppSandboxApi } from "@/app/sandbox/sandboxApi";
import { createAppWorksheetApi } from "@/app/worksheet/worksheetApi";
import { createWorksheetStore } from "@/app/worksheet/worksheetStore";
import { createSandboxController } from "@/app/sandbox/sandboxController";
import { createFocusIssue } from "@/app/focusIssue";
import { createFileActions } from "@/app/registerFileCommands";
import { createProjectAwareFileActions } from "@/app/registerProjectCommands";
import { requestSql } from "@/app/sqlExport/requestSql";
import { appSqlExportStore } from "@/app/sqlExport/store";
import { createUnsavedGuard } from "@/app/unsavedGuard";
import { settingsStore } from "@/app/settings";
import { createShortcutDispatcher } from "@/app/shortcuts";
import { editorStore, selectIsDirty, useEditor } from "@/app/store";
import { uiStore } from "@/app/ui";
import { checkFileSize, safeParse } from "@/domain/serialization/parse";
import { CommandPalette } from "@/components/CommandPalette";
import { ConfirmDeleteDialog } from "@/components/dialogs/ConfirmDeleteDialog";
import { ConflictDialog } from "@/components/dialogs/ConflictDialog";
import { CreateRelationshipDialog } from "@/components/dialogs/CreateRelationshipDialog";
import { MessageDialog } from "@/components/dialogs/MessageDialog";
import { MoveTableDialog } from "@/components/dialogs/MoveTableDialog";
import { SearchNodesDialog } from "@/components/dialogs/SearchNodesDialog";
import { SqlExportDialog } from "@/components/dialogs/SqlExportDialog";
import { ShortcutsDialog } from "@/components/dialogs/ShortcutsDialog";
import { UnsavedChangesDialog } from "@/components/dialogs/UnsavedChangesDialog";
import { SignInPage, SignUpPage } from "@/components/auth/AuthPages";
import { SignInDialog } from "@/components/auth/SignInDialog";
import { Dashboard, type DashboardActions } from "@/components/dashboard/Dashboard";
import { ManageSchemas } from "@/components/manage/ManageSchemas";
import { PageLoading } from "@/components/common/Skeleton";
import { ImportSqlDialog } from "@/components/dialogs/ImportSqlDialog";
import { requestImport } from "@/app/sqlImport/requestImport";
import { createImportSqlStore } from "@/app/sqlImport/store";
import { importSqlRows } from "@/domain/commands/dataCommands";
import { downloadBlob } from "@/app/export/download";
import { type SchemaSource } from "@/domain/export/fileName";
import { createMeasure } from "@/app/export/measure";
import { renderPng } from "@/app/export/png";
import { createExportStore } from "@/app/export/store";
import { readCanvasView } from "@/app/export/view";
import { ExportImageDialog } from "@/components/dialogs/ExportImageDialog";
import { CsvImportDialog } from "@/components/data/CsvImportDialog";
import { DataGridDialog } from "@/components/data/DataGridDialog";
import { GenerateRowsDialog } from "@/components/data/GenerateRowsDialog";
import { createWorkerLayoutClient } from "@/app/layoutClient";
import { serialize } from "@/domain/serialization/serialize";
import { NotFoundPage } from "@/components/pages/NotFoundPage";
import { RevisionPanel } from "@/components/revisions/RevisionPanel";
import { SandboxPanel } from "@/components/sandbox/SandboxPanel";
import { WorksheetPage } from "@/components/worksheet/WorksheetPage";
import { AppHeader } from "@/components/shell/AppHeader";
import { AppShell } from "@/components/shell/AppShell";
import { ArchivedBanner } from "@/components/shell/ProjectStatus";

// Registered once at module load, before the first render, so controls know which commands exist.
const unsavedGuard = createUnsavedGuard(editorStore, uiStore);
/** The open schema, which names every download (feature 017 FR-009). */
const schemaSource = (): SchemaSource => {
  const source = appDocumentSource.getState().source;
  return source.kind === "server"
    ? { kind: "server", projectName: source.name }
    : { kind: "local", fileName: uiStore.getState().fileName };
};
const sqlExportStore = appSqlExportStore({
  getModel: () => editorStore.getState().model,
  getSource: schemaSource,
  request: (model) => requestSql(model),
});
const focusIssue = createFocusIssue(editorStore, uiStore);
const files = createFileService(window);
const navigate = (path: string, options?: { replace?: boolean }) =>
  appNavigation.getState().navigate(path, options);
const localFileActions = (confirmDiscard: () => Promise<boolean>) =>
  createFileActions({ editor: editorStore, ui: uiStore, files, confirmDiscard });
const fileActions = createProjectAwareFileActions({
  local: localFileActions(unsavedGuard.confirmDiscard),
  localWithoutAsking: localFileActions(async () => true),
  editor: editorStore,
  ui: uiStore,
  files,
  source: appDocumentSource,
  autosave: appAutosave,
  confirmDiscard: unsavedGuard.confirmDiscard,
  navigate,
});

/** Sandbox runs of the open server project (feature 005). */
const sandboxRuns = createRunStore(createAppSandboxApi(appSession));
const sandbox = createSandboxController({
  runs: sandboxRuns,
  editor: editorStore,
  source: appDocumentSource,
  autosave: appAutosave,
});

/**
 * The SQL Worksheet (feature 018): one read-only worksheet session for the open server project,
 * on its own page (`/projects/<id>/worksheet`). It ends when the user leaves that page, when
 * another project (or a local model) is opened, and when the site goes away. The worksheet tabs
 * and history stay in memory per project (FR-055).
 */
const worksheet = createWorksheetStore({ api: createAppWorksheetApi(appSession) });
appNavigation.subscribe((state) => {
  if (state.route.name !== "worksheet" && worksheet.getState().open)
    void worksheet.getState().close();
});
appDocumentSource.subscribe((state) => {
  const projectId = worksheet.getState().projectId;
  if (!projectId) return;
  if (state.source.kind !== "server" || state.source.projectId !== projectId)
    void worksheet.getState().close();
});
window.addEventListener("pagehide", () => worksheet.getState().endOnUnload());

/** The revision panel's open state (outside React so the command can open it). */
let setHistoryOpen: (open: boolean) => void = () => undefined;

/** "Import SQL" (feature 007): one store for the editor and the dashboard. */
let importLayoutClient: ReturnType<typeof createWorkerLayoutClient> | null = null;
const sqlImport = createImportSqlStore({
  request: (sql, dialect) => requestImport(sql, { dialect }),
  layout: (model) => (importLayoutClient ??= createWorkerLayoutClient()).layout(model),
  signedIn: () => appSession.getState().status === "signedIn",
  async openLocal(model) {
    if (!(await unsavedGuard.confirmDiscard())) return false;
    appDocumentSource.getState().setLocal();
    editorStore.getState().load(model);
    uiStore.getState().setFileName(null);
    if (appNavigation.getState().route.name !== "editor") navigate("/editor");
    return true;
  },
  async createProject(name, model) {
    const result = await appProjectSession.importSql(name, serialize(model));
    return result.kind === "ok"
      ? { ok: true }
      : {
          ok: false,
          message: result.kind === "refused" ? result.message : "The schema couldn't be created.",
        };
  }, // Feature 014: an INSERT-only script adds its rows to the schema open in the editor.
  openSchema() {
    const route = appNavigation.getState().route.name;
    const signedIn = appSession.getState().status === "signedIn";
    if (route !== "editor" && !(route === "home" && !signedIn)) return null;
    return editorStore.getState().model;
  },
  addRows(rows) {
    const result = editorStore.getState().dispatch(importSqlRows(rows));
    return result.ok ? { ok: true } : { ok: false, reason: result.reason };
  },
});

/** "Export image" (feature 008): SVG or PNG of the diagram, entirely in the browser. */
const imageExport = createExportStore({
  model: () => editorStore.getState().model,
  source: schemaSource,
  view: () => readCanvasView(),
  measure: () => createMeasure(),
  renderPng: (scene, options) => renderPng(scene, options),
  download: (blob, fileName) => downloadBlob(blob, fileName),
});

registerAppCommands({
  registry: commandRegistry,
  editor: editorStore,
  ui: uiStore,
  settings: settingsStore,
  fileActions,
  sqlExport: { generate: () => sqlExportStore.getState().generate() },
  projects: {
    source: appDocumentSource,
    saveToFile: () => fileActions.saveToFile(),
    openHistory: () => setHistoryOpen(true),
  },
  sandbox: {
    request: () => sandbox.getState().request(),
    openHistory: () => sandbox.getState().openHistory(),
    worksheet: () => {
      const source = appDocumentSource.getState().source;
      if (source.kind === "server") navigate(worksheetPath(source.projectId));
    },
  },
  sqlImport: { open: () => sqlImport.getState().openDialog() },
  exportImage: { open: () => imageExport.getState().openDialog() },
  navigation: {
    async goToProjects() {
      // A server project is saved by autosave; a local model asks before its changes are lost.
      const local = appDocumentSource.getState().source.kind !== "server";
      if (local && !(await unsavedGuard.confirmDiscard())) return;
      navigate("/");
    },
    async goToManageSchemas() {
      const local = appDocumentSource.getState().source.kind !== "server";
      if (local && !(await unsavedGuard.confirmDiscard())) return;
      navigate("/schemas");
    },
  },
});

const dispatcher = createShortcutDispatcher({ registry: commandRegistry, settings: settingsStore });

/** The editor with its dialogs and keyboard shortcuts (MVP 1), plus the server-project dialogs. */
function EditorApp() {
  const source = useStore(appDocumentSource, (s) => s.source);
  const dirty = useEditor(selectIsDirty);
  const [historyOpen, setOpen] = useState(false);

  useEffect(() => {
    setHistoryOpen = setOpen;
    const onKeyDown = (event: KeyboardEvent) => {
      dispatcher.handleKeyDown(event);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      setHistoryOpen = () => undefined;
    };
  }, []);

  const server = source.kind === "server" ? source : null;
  const restoreToList = async () => {
    if (!server) return;
    const result = await appProjectsApi.update(server.projectId, { archived: false });
    if (result.kind === "ok") {
      appDocumentSource.getState().update({ archived: false });
      appAutosave.getState().reset();
    }
  };

  return (
    <>
      <AppShell
        banner={server?.archived ? <ArchivedBanner onRestore={() => void restoreToList()} /> : null}
      />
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
      <SearchNodesDialog />
      <ImportSqlDialog
        store={sqlImport}
        signedIn={server !== null || appSession.getState().status === "signedIn"}
      />
      <MoveTableDialog />
      <ExportImageDialog store={imageExport} />
      <DataGridDialog />
      <CsvImportDialog />
      <GenerateRowsDialog />
      <ConflictDialog
        autosave={appAutosave}
        onSaveAsCopy={async () => {
          await appProjectSession.saveAsCopy();
        }}
        onReload={async () => {
          await appProjectSession.reloadLatest();
        }}
      />
      <SignInDialog autosave={appAutosave} session={appSession} />
      <RevisionPanel
        open={historyOpen && server !== null}
        projectId={server?.projectId ?? null}
        api={appProjectsApi}
        dirty={dirty}
        readOnly={server?.archived ?? false}
        onClose={() => setOpen(false)}
        onRestore={async (number) => {
          await appProjectSession.restore(number);
        }}
      />
      {server ? <SandboxPanel controller={sandbox} runs={sandboxRuns} /> : null}
    </>
  );
}

/** The SQL Worksheet page of the open server project (feature 018). */
function WorksheetRoute({ projectId }: { projectId: string }) {
  const name = useStore(appDocumentSource, (s) =>
    s.source.kind === "server" ? s.source.name : "",
  );
  const model = useEditor((s) => s.model);
  return (
    <WorksheetPage
      store={worksheet}
      projectId={projectId}
      projectName={name}
      model={model}
      header={
        <AppHeader
          variant="worksheet"
          session={appSession}
          navigate={navigate}
          onProjects={() => navigate("/")}
          onManage={() => navigate("/schemas")}
        />
      }
      onBack={() => navigate(`/projects/${projectId}`)}
    />
  );
}

/** A server project's link (contracts/editor-ui.md §1): opens it, or explains why it can't. */
function ProjectRoute({
  projectId,
  page = "editor",
}: {
  projectId: string;
  page?: "editor" | "worksheet";
}) {
  const source = useStore(appDocumentSource, (s) => s.source);
  const current = source.kind === "server" && source.projectId === projectId;
  const [result, setResult] = useState<OpenResult | null>(null);

  useEffect(() => {
    if (current) return;
    let cancelled = false;
    void appProjectSession.open(projectId).then((outcome) => {
      if (!cancelled) setResult(outcome);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open only when the link changes
  }, [projectId]);

  if (current)
    return page === "worksheet" ? <WorksheetRoute projectId={projectId} /> : <EditorApp />;
  if (result === null) {
    return <PageLoading label="Opening the schema…" />;
  }
  const message =
    result.kind === "unreadable"
      ? `This schema can't be opened: ${result.message}`
      : result.kind === "unavailable"
        ? "SchemaForge can't be reached right now. Try again shortly."
        : "This schema doesn't exist, or it isn't yours.";
  return (
    <NotFoundPage
      title={
        result.kind === "notFound" || result.kind === "signedOut"
          ? "Schema not found"
          : "Schema can't be opened"
      }
      message={message}
      linkLabel="Back to schemas"
      onHome={() => navigate("/")}
    />
  );
}

/** The file name without its extensions, as the default project name for an import. */
const nameFromFile = (fileName: string) =>
  fileName.replace(/(\.schemaforge)?\.json$/i, "") || "Imported model";

const dashboardActions: DashboardActions = {
  importSql: () => sqlImport.getState().openDialog(),
  open: (projectId) => navigate(`/projects/${projectId}`),
  openWorksheet: (projectId) => navigate(worksheetPath(projectId)),
  async createNew(name) {
    const result = await appProjectSession.createNew(name);
    return result.kind === "ok"
      ? { ok: true }
      : {
          ok: false,
          message: result.kind === "refused" ? result.message : "The schema couldn't be created.",
        };
  },
  openLocalFile() {
    appDocumentSource.getState().setLocal();
    navigate("/editor");
    commandRegistry.run("model.open");
  },
  async pickImport() {
    const file = await files.open().catch(() => null);
    if (!file) return null;
    const tooLarge = checkFileSize(file.size);
    if (tooLarge) return { message: `Cannot import ${file.name}: ${tooLarge}` };
    const bytes = await file.read();
    const parsed = safeParse(bytes);
    if (!parsed.ok) return { message: `Cannot import ${file.name}: ${parsed.message}` };
    return { name: nameFromFile(file.name), text: new TextDecoder().decode(bytes) };
  },
  async importFile(name, text) {
    const result = await appProjectSession.importFile(name, text);
    return result.kind === "ok"
      ? { ok: true }
      : {
          ok: false,
          message: result.kind === "refused" ? result.message : "The file couldn't be imported.",
        };
  },
};

/** How long the first session check may show a neutral loading view (contracts/editor-ui.md §1). */
const SESSION_CHECK_MS = 3000;

/**
 * The route switch (feature 004, T031, T047, T065; contracts/editor-ui.md §1). Signed out, `/` and
 * `/editor` show the MVP 1 editor unchanged; signed in, `/` is the dashboard.
 */
export function App() {
  const route = useStore(appNavigation, (state) => state.route);
  const status = useStore(appSession, (state) => state.status);
  const projectName = useStore(appDocumentSource, (s) =>
    s.source.kind === "server" ? s.source.name : undefined,
  );
  const [checkTimedOut, setCheckTimedOut] = useState(false);
  const signedIn = status === "signedIn";
  // After 3 s the app goes on as signed out, even if the first check hasn't answered yet.
  const effective = status === "unknown" && checkTimedOut ? "signedOut" : status;

  useEffect(() => unsavedGuard.installBeforeUnload(window), []);
  // Recent projects (feature 006, FR-034): a server project opened here, for the signed-in user.
  const openProjectId = useStore(appDocumentSource, (s) =>
    s.source.kind === "server" ? s.source.projectId : null,
  );
  const userId = useStore(appSession, (s) => s.user?.id ?? null);
  useEffect(() => {
    if (openProjectId && userId) recordRecent(userId, openProjectId);
  }, [openProjectId, userId]);
  useEffect(() => {
    void appSession.getState().start();
    const timeout = setTimeout(() => setCheckTimedOut(true), SESSION_CHECK_MS);
    return () => clearTimeout(timeout);
  }, []);
  useEffect(() => {
    document.title = routeTitle(route, { signedIn, projectName });
  }, [route, signedIn, projectName]);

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
    return <PageLoading label="Loading SchemaForge…" />;
  }

  switch (route.name) {
    case "home":
      return signedIn ? (
        <>
          <Dashboard
            session={appSession}
            projects={appProjectsStore}
            actions={dashboardActions}
            navigate={navigate}
          />
          <ImportSqlDialog store={sqlImport} signedIn />
        </>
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
    case "manage":
      return signedIn ? (
        <ManageSchemas
          session={appSession}
          store={appManageStore}
          open={(projectId) => navigate(`/projects/${projectId}`)}
          navigate={navigate}
        />
      ) : (
        redirect(`/sign-in?next=${encodeURIComponent("/schemas")}`)
      );
    case "project":
      if (!signedIn) {
        return redirect(`/sign-in?next=${encodeURIComponent(`/projects/${route.projectId}`)}`);
      }
      return <ProjectRoute key={route.projectId} projectId={route.projectId} />;
    case "worksheet":
      if (!signedIn) {
        return redirect(`/sign-in?next=${encodeURIComponent(worksheetPath(route.projectId))}`);
      }
      return <ProjectRoute key={route.projectId} projectId={route.projectId} page="worksheet" />;
    default:
      return <NotFoundPage onHome={() => navigate("/")} />;
  }
}
