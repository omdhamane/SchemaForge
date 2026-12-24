/**
 * The editor's header (T031, T077, FR-001; feature 006 T024 – T025): the app header with the
 * editor bar under it, as one `banner` landmark. "Projects" runs `nav.projects`, which asks about
 * unsaved changes before leaving.
 */
import { commandRegistry } from "@/app/commands";
import { appNavigation } from "@/app/navigation";
import { appAutosave } from "@/app/projects/appProjects";
import { appDocumentSource } from "@/app/projects/documentSource";
import { appSession } from "@/app/session/sessionStore";
import { AppHeader } from "./AppHeader";
import { EditorBar } from "./EditorBar";

export function Header() {
  const toProjects = () => commandRegistry.run("nav.projects");
  return (
    <AppHeader
      variant="editor"
      session={appSession}
      navigate={(path) => appNavigation.getState().navigate(path)}
      onProjects={toProjects}
      onManage={() => commandRegistry.run("nav.manageSchemas")}
    >
      <EditorBar
        source={appDocumentSource}
        autosave={appAutosave}
        session={appSession}
        onProjects={toProjects}
      />
    </AppHeader>
  );
}
