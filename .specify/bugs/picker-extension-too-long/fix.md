# Bug Fix: Save and Open fail in Chrome — picker accept extension too long

- **Slug**: picker-extension-too-long
- **Fixed**: 2026-11-10
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

The file pickers now accept only `.json`, which satisfies Chrome's accept-extension rule (leading
dot, at most 16 characters, `[A-Za-z0-9+.]`); `.schemaforge.json` (17 characters) made Chrome
reject every Save, Save as and Open call. Unexpected failures of New, Open, Save and Save as are now
shown in the message dialog instead of only the console; a cancelled picker still shows nothing.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/web/src/app/fileService/pickerExtension.ts` | added | Chrome's rule as `PICKER_EXTENSION_PATTERN` and `isValidPickerExtension`; no imports, so the e2e fake can use it in the page |
| `apps/web/src/app/fileService/fileService.ts` | modified | `FILE_TYPES` lists `.json` only; re-exports `isValidPickerExtension`; `isAbort` checks the error's `name` instead of `instanceof Error` |
| `apps/web/src/app/registerFileCommands.ts` | modified | `registerFileCommands(registry, actions, ui?)`: logs and opens the message dialog with a per-command title; ignores `AbortError` |
| `apps/web/src/app/registerAppCommands.ts` | modified | passes the UI store to `registerFileCommands` |
| `apps/web/tests/e2e/support/fsAccessFake.ts` | modified | both fake pickers validate `types` with Chrome's rule and throw a `TypeError` like Chrome |
| `apps/web/tests/unit/app/fileService.test.ts` | updated tests | rule tests, `FILE_TYPES` test, dialog tests; the assertion that pinned `.schemaforge.json` in the accept list replaced |

The suggested file name is unchanged: `untitled.schemaforge.json`. The fallback `<input accept>`
value (`ACCEPT`, Firefox/Safari) is unchanged; it has no such rule.

## Diff Highlights

```ts
// fileService.ts
export const FILE_TYPES = [
  { description: "SchemaForge model", accept: { "application/json": [".json"] } },
];

// registerFileCommands.ts
promise.catch((error: unknown) => {
  if (isAbort(error)) return;
  console.error(error);
  ui?.getState().openAlert({ title, message });
});
```

## Tests Added or Updated

- `tests/unit/app/fileService.test.ts` › picker file types › "has only accept extensions Chrome
  allows" — every extension in `FILE_TYPES` passes the rule (failed before the fix).
- › "still lets SchemaForge files be picked" — `.json` stays in the list.
- › `isValidPickerExtension` table — 16 characters allowed, 17 refused, leading dot required,
  `[A-Za-z0-9+.]` only.
- › file commands › "shows an unexpected … failure in the message dialog" (New, Open, Save,
  Save as) — title per command, the error's message, still logged.
- › "does not show a dialog when the user cancels a picker (AbortError)".
- › "shows a generic message when the failure has none".
- › "suggests a .schemaforge.json name and file type" — updated: the suggested name keeps
  `.schemaforge.json`, and the picker receives `FILE_TYPES`.
- `tests/e2e/support/fsAccessFake.ts` — the fake now refuses invalid `types`; before the fix, 6 of
  the File System Access journeys in `us3-save-open.spec.ts` failed against it (Chromium), the
  real symptom.

## Local Verification

- Tests first: the new unit tests failed (`isValidPickerExtension` missing, `FILE_TYPES` invalid);
  `npx playwright test us3-save-open --project=chromium` with the stricter fake: 6 failed, 2 passed.
- After the fix: `npx vitest run` (apps/web) → 42 files, 640 tests passed;
  `npx playwright test us3-save-open a11y` (Chromium, Firefox) → 34 passed; `tsc -b`, ESLint and
  Prettier clean.
- `tools\verify.cmd full` → see the final report.
- Not checked by hand in a real Chrome window (the native pickers can't be driven by Playwright);
  the fake now applies Chrome's documented rule.

## Deviations from Assessment

- `isAbort` changed from `error instanceof Error && name === "AbortError"` to a check of `name`
  alone: under jsdom a `DOMException` is not `instanceof Error`, so the AbortError test failed. In
  browsers `DOMException` is an `Error`, so cancellation handling there was already correct.
- The rule lives in a new, dependency-free `pickerExtension.ts` (re-exported from
  `fileService.ts`) so the e2e fake can import it in Node without the app's `@/` aliases.

## Follow-ups

- Check Save and Open once by hand in a current Chrome build.
- The Chrome version that introduced the check is still unknown (assessment open question); it
  doesn't affect the fix.
