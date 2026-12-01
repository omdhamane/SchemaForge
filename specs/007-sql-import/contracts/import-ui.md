# Contract: import UI

Builds on feature 006's shell, dialog style, command registry and announcements.

## 1. Entry points (FR-001)

| Where | Control | Command |
| --- | --- | --- |
| Editor File menu | "Import SQL…" | `model.importSql` |
| Command palette | "Import SQL…" | `model.importSql` |
| Dashboard quick actions (signed in) | "Import SQL" card, "Turn a PostgreSQL script into a project." | `model.importSql` (opens the dialog on the dashboard) |

`model.importSql` has no shortcut (Mod+Shift+I is taken by browsers' developer tools; the palette
and File menu cover keyboard access). Read-only projects don't disable it, because it creates a
new model.

## 2. Dialog "Import SQL" (FR-002, FR-003, FR-060, FR-061)

Panel style of feature 006 (layout.md §7). Two steps in one dialog:

1. **Script**
   - `textarea` labelled "PostgreSQL script", with a monospace font and a visible size counter
     ("12 KB of 1 MB").
   - Button "Choose a .sql file…" (a native file input, `accept=".sql,text/plain"`). A larger file
     is refused before reading: "The file is larger than 1 MB."
   - Primary button "Read script"; "Cancel".
   - While reading, the button shows a spinner and "Reading…"; `aria-busy` on the form.
2. **Review**
   - Heading "What will be imported".
   - A definition list of the summary counts (tables, columns, primary keys, unique constraints,
     indexes, relationships).
   - Heading "Report" with up to three groups, errors first: "Not imported (n)", "Changed (n)",
     "Skipped (n)". Each is a list of items "Line 12: <message>".
   - Button "Copy report" (plain text, one item per line).
   - Signed in: a "Project name" field (default from the file name or "Imported schema"; made unique against the user's projects, e.g. "Shop (2)").
   - Primary button "Import" or, with errors, "Import with n problems". Buttons "Back" and "Cancel".

Announcements (polite live region):

- After reading: "Read 12 statements: 4 tables, 2 relationships, 3 items in the report."
- After import: "Imported 4 tables."

Errors from the endpoint (refusal, timeout, unavailable) show in an `alert` in step 1 with the
message; the text stays.

Focus:

- opening focuses the textarea;
- "Read script" moves focus to the Review heading;
- "Back" returns to the textarea;
- closing returns focus to the opener (feature 006 dialog behaviour).

## 3. After confirming (FR-004 – FR-007)

- **Signed out**: the unsaved-changes question if needed (feature 001), then auto-layout, then
  `load()` (empty undo history). The canvas shows the model and fits the view.
- **Signed in**: auto-layout, then a new project with kind `import`. The editor navigates to it.
  A refusal (for example, the name is taken) shows in the dialog's project-name field
  (`aria-invalid`, message), and nothing is created.

## 4. Unavailable (FR-057)

When the endpoint answers 429, 503 or 504 (gateway), or the gateway can't be reached, step 1 shows
"SQL import is temporarily unavailable. Try again in a moment." The rest of the editor is
unaffected.
