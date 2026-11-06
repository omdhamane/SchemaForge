/**
 * Application shell (T031, FR-001), per the SchemaForge reference: navy header, left Modeling
 * Tools panel, grid canvas, right Properties panel. Each region has `data-region` for F6 cycling
 * (app/regions.ts) and is a labelled landmark. DOM order matches visual order.
 */
import { SchemaCanvas } from "@/components/canvas/SchemaCanvas";
import { PropertiesPanel } from "@/components/properties/PropertiesPanel";
import { Header } from "./Header";
import { ModelingTools } from "./ModelingTools";

export function AppShell() {
  return (
    <div className="flex h-screen flex-col bg-canvas text-ink">
      <Header />
      <div className="flex min-h-0 flex-1">
        <ModelingTools />
        <main
          data-region="canvas"
          tabIndex={-1}
          aria-label="Schema canvas"
          className="relative min-w-0 flex-1 focus:outline-none"
        >
          <SchemaCanvas />
        </main>
        <PropertiesPanel />
      </div>
    </div>
  );
}
