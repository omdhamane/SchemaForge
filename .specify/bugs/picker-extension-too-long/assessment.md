# Bug Assessment: Save and Open fail in Chrome — picker accept extension too long

- **Slug**: picker-extension-too-long
- **Created**: 2026-11-10
- **Source**: pasted text
- **Verdict**: valid
- **Severity**: high

## Report (verbatim or summarized)

> Ctrl+S and Open fail in current Chrome: showSaveFilePicker/showOpenFilePicker throw "Extension
> '.schemaforge.json' cannot be longer than 16 characters" (FILE_TYPES in
> apps/web/src/app/fileService/fileService.ts). Fix: list only ".json" in the picker accept types
> (keep the suggested name untitled.schemaforge.json). Also: (1) show unexpected errors from
> model.new/open/save/saveAs in the MessageDialog instead of only console.error, ignoring
> AbortError (user cancelled); (2) make the e2e File System Access fake reject accept extensions
> that break Chrome's rule (max 16 chars, leading dot, [A-Za-z0-9+.] only) and add a unit test for
> FILE_TYPES.

## Symptom

In current Chrome (and other Chromium browsers using the File System Access path), Save
(Ctrl/Cmd+S, header button), Save as and Open do nothing visible: the picker never opens, because
Chrome throws a `TypeError` while validating the picker's `types` option. Expected: the save or
open picker appears. The error only reaches `console.error`, so the user gets no feedback.

## Reproduction

1. Open the editor in a current Chromium browser (File System Access API available).
2. Press Ctrl/Cmd+S, or choose Open.
3. Nothing happens; the console shows `TypeError: … Extension '.schemaforge.json' cannot be longer
   than 16 characters`.

The exact Chrome version that introduced the check is not recorded in the report
[NEEDS CLARIFICATION: Chrome version], but the rule itself is concrete: each accept extension must
start with `.`, be at most 16 characters, and use only `[A-Za-z0-9+.]`. `.schemaforge.json` is
17 characters.

## Suspected Code Paths

- `apps/web/src/app/fileService/fileService.ts:14-16` — `FILE_TYPES` lists
  `[FILE_EXTENSION, ".json"]`, i.e. `".schemaforge.json"` (17 characters) as an accept extension.
- `apps/web/src/app/fileService/fsAccess.ts:31-35, 58-62` — passes `FILE_TYPES` to
  `showOpenFilePicker` and `showSaveFilePicker`; the catch blocks swallow only `AbortError` and
  rethrow everything else.
- `apps/web/src/app/registerFileCommands.ts:72-74` — `report()` sends every rejected file action to
  `console.error`, so the rethrown `TypeError` is invisible to the user.
- `apps/web/tests/unit/app/fileService.test.ts:90-103` — asserts that the picker's accept list
  *contains* `FILE_EXTENSION`; it pins the buggy value instead of Chrome's rule.
- `apps/web/tests/e2e/support/fsAccessFake.ts:19-49` — the in-page fake ignores `types`, so the e2e
  suites (Chromium and Firefox) never exercised Chrome's validation; that is why the bug passed CI.

Not affected: `ACCEPT` (the fallback `<input accept>` value, Firefox/Safari path), which has no
such length rule; and the suggested name `untitled.schemaforge.json`, which is a file name, not an
accept extension.

## Root Cause Hypothesis

`FILE_TYPES` declares the compound extension `.schemaforge.json` as a picker accept extension.
Chrome validates accept extensions (leading dot, at most 16 characters, `[A-Za-z0-9+.]`) and
rejects the whole call with a `TypeError` before showing the picker. The test fake doesn't
validate `types`, and the unit test asserts the invalid value, so nothing caught it. Confidence:
**high** (the report's error message names the value, and the value's length is 17).

## Proposed Remediation

**Preferred**: list only `.json` in `FILE_TYPES` (`accept: { "application/json": [".json"] }`).
SchemaForge files end in `.json`, so they are still selectable, and the suggested name
(`untitled.schemaforge.json`) keeps the full double extension. Add a small validator for Chrome's
accept-extension rule, used by (a) a unit test that checks every extension in `FILE_TYPES`, and
(b) the e2e File System Access fake, whose `showOpenFilePicker`/`showSaveFilePicker` then reject
an invalid `types` option with a `TypeError` like Chrome. In `registerFileCommands.ts`, show
unexpected errors from New, Open, Save and Save as in the existing MessageDialog (`ui.openAlert`)
while still ignoring `AbortError` (user cancelled); keep `console.error` for diagnostics.

**Alternatives**:
- Keep `.schemaforge.json` and wrap the call in a retry without `types` — hides the problem and
  changes the picker's filter silently; rejected.
- A shorter custom extension (e.g. `.sfmodel`) — a file-format change across features; out of
  scope.

**Files likely to change**:
- `apps/web/src/app/fileService/fileService.ts`
- `apps/web/src/app/registerFileCommands.ts`
- `apps/web/tests/e2e/support/fsAccessFake.ts`
- `apps/web/tests/unit/app/fileService.test.ts`
- `apps/web/tests/unit/app/` (file-command error reporting test)

**Tests to add or update**:
- Unit: every accept extension in `FILE_TYPES` satisfies Chrome's rule; replace the assertion
  that pins `FILE_EXTENSION` in the accept list; keep the suggested-name assertion.
- Unit: a rejected `newModel`/`open`/`save` action opens the MessageDialog with the error; an
  `AbortError` does not.
- E2E fake: rejects invalid accept extensions with a `TypeError`, so the existing save/open e2e
  tests fail on the current `FILE_TYPES` and pass after the fix.

## Risks & Considerations

- The open picker's filter becomes "any .json file". Files that aren't SchemaForge models are
  still refused by `safeParse` with a clear message, so this is safe.
- Showing errors in a dialog must not fire for a cancelled picker (`AbortError`); the existing
  `isAbort` helper covers that.
- The fake's validation must copy Chrome's rule exactly; a stricter fake would fail valid code.

## Open Questions

- [NEEDS CLARIFICATION: the Chrome version that added the check — doesn't affect the fix.]
