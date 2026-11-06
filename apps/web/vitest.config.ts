import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Unit, component, and contract tests (research R11). Coverage floor per Constitution V.2:
// 80 % line coverage on the domain and application layers.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // T098b, ADR-0002: Radix overlays import react-remove-scroll, whose injected <style> tags
      // violate `style-src 'self'`. The app never scrolls, so a no-scroll-lock stand-in is used.
      "react-remove-scroll": fileURLToPath(
        new URL("./src/vendor/removeScroll.tsx", import.meta.url),
      ),
    },
  },
  test: {
    environment: "jsdom",
    globals: false,
    setupFiles: ["./tests/setup.ts"],
    include: [
      "tests/unit/**/*.test.{ts,tsx}",
      "tests/component/**/*.test.{ts,tsx}",
      "tests/contract/**/*.test.{ts,tsx}",
    ],
    exclude: ["tests/e2e/**", "tests/perf/**", "node_modules/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary", "html"],
      include: ["src/domain/**", "src/app/**"],
      thresholds: {
        "src/domain/**": { lines: 80 },
        "src/app/**": { lines: 80 },
      },
    },
  },
});
