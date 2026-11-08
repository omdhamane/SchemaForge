// ESLint flat config for the SchemaForge monorepo.
// Constitution VI.1 (TypeScript strict, no `any` without justification) and
// VIII.3 (no hard-coded colors in components: colors come from packages/design-tokens).
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import prettier from "eslint-config-prettier";

/** Hex colors (#rgb, #rgba, #rrggbb, #rrggbbaa) and CSS color functions. */
const COLOR_LITERAL =
  "/(^|[^&\\w])#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\\b|\\b(rgba?|hsla?|oklch|oklab|lab|lch|hwb)\\(/";

/** Tailwind arbitrary color values such as bg-[#06234B] or text-[rgb(0,0,0)]. */
const ARBITRARY_TAILWIND_COLOR =
  "/\\b(bg|text|border|ring|outline|fill|stroke|from|via|to|shadow|decoration|accent|caret|divide|placeholder)-\\[(#|rgba?\\(|hsla?\\(|oklch\\()/";

const colorMessage =
  "Hard-coded colors are not allowed (Constitution VIII.3). Use a design-token class or CSS variable from packages/design-tokens.";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.venv/**",
      "**/dist/**",
      "**/coverage/**",
      "**/generated/**",
      "**/playwright-report/**",
      "**/playwright-report-container/**",
      "**/playwright-report-services/**",
      "**/test-results/**",
      ".specify/**",
      ".claude/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node },
    },
    rules: {
      // VI.1: `any` needs an inline `eslint-disable-next-line` with a justification comment.
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    // Browser app: React hooks, accessibility lint, and the color ban.
    files: ["apps/web/src/**/*.{ts,tsx}"],
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: {
      "react-hooks": reactHooks,
      "jsx-a11y": jsxA11y,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.flatConfigs.recommended.rules,
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=${COLOR_LITERAL}]`, message: colorMessage },
        { selector: `TemplateElement[value.raw=${COLOR_LITERAL}]`, message: colorMessage },
        { selector: `Literal[value=${ARBITRARY_TAILWIND_COLOR}]`, message: colorMessage },
        {
          selector: `TemplateElement[value.raw=${ARBITRARY_TAILWIND_COLOR}]`,
          message: colorMessage,
        },
        { selector: `JSXText[value=${ARBITRARY_TAILWIND_COLOR}]`, message: colorMessage },
      ],
    },
  },
  {
    // Shared rules must trim like the Python engine: ASCII whitespace only (validation-rules.md).
    files: ["apps/web/src/domain/**/*.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          property: "trim",
          message: "Use trimAscii() from src/domain/text.ts (contract: ASCII-only trimming).",
        },
        { property: "trimStart", message: "Use trimAscii() from src/domain/text.ts." },
        { property: "trimEnd", message: "Use trimAscii() from src/domain/text.ts." },
      ],
    },
  },
  {
    files: ["apps/web/tests/**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  {
    // Allow the a11y helper and Playwright files to run in node.
    files: [
      "**/*.config.{js,ts,mjs}",
      "**/scripts/**/*.{ts,js,mjs}",
      "apps/web/security/**/*.ts",
      "infra/**/*.mjs",
    ],
    languageOptions: { globals: { ...globals.node } },
  },
  prettier,
);
