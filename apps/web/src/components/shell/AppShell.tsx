/**
 * Application shell (T031, FR-001), per the SchemaForge reference: navy header, left Modeling
 * Tools panel, grid canvas with the issues panel below it (T082), right Properties panel. Each region has `data-region` for F6 cycling
 * (app/regions.ts) and is a labelled landmark. DOM order matches visual order.
 */
import { SchemaCanvas } from "@/components/canvas/SchemaCanvas";
import { PropertiesPanel } from "@/components/properties/PropertiesPanel";
import { IssuesPanel } from "@/components/validation/IssuesPanel";
import { Header } from "./Header";
import { ModelingTools } from "./ModelingTools";

export function AppShell() {
  return (
    <div className="flex h-screen flex-col bg-canvas text-ink">
      <Header />
      <div className="flex min-h-0 flex-1">
        <ModelingTools />
        <div className="flex min-w-0 flex-1 flex-col">
          <main
            data-region="canvas"
            tabIndex={-1}
            aria-label="Schema canvas"
            className="relative min-h-0 flex-1 focus:outline-none"
          >
            <SchemaCanvas />
          </main>
          <IssuesPanel />
        </div>
        <PropertiesPanel />
      </div>
    </div>
  );
}
