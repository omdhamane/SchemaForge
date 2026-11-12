# Contract: Editor UI for the sandbox

FR-050, FR-051, research R14. Everything uses design tokens and existing components (dialogs,
dropdowns, tabs); axe WCAG 2.2 AA with 0 violations in every state below (SC-009).

## 1. Commands

| Command | Where | Enabled when |
|---|---|---|
| `sandbox.run` "Run in sandbox" | header button next to History; File menu | a server project, not archived, signed in |
| `sandbox.history` "Sandbox runs…" | File menu; the panel's History tab | a server project, signed in |

`sandbox.run` with unsaved changes opens a confirmation dialog: "Your latest changes aren't saved.
The sandbox runs the last saved revision." It has three buttons:

- **Save and run**: the default and first-focused button; it saves, then runs the new revision.
- **Run saved revision**.
- **Cancel**.

With local files or signed out, neither command is registered (FR-006).

## 2. Sandbox panel

A non-modal side dialog `aria-label="Sandbox"`, like the revision panel. Its header shows:

- the run's revision ("Revision 7");
- a status badge;
- times: queued, started, finished and duration.

It has four tabs: **Result**, **Log**, **Script** and **History**.

| Status | Badge text | Token pair (tested) | Extra |
|---|---|---|---|
| queued | "Queued — position N" | `neutral.muted-text` on `semantic.surface` | Cancel button |
| running | "Running…" | `semantic.link` on `semantic.surface` | Cancel button, elapsed seconds |
| succeeded | "Succeeded" | `semantic.success` on `semantic.surface` | — |
| failed | "Failed" | `semantic.error` on `semantic.surface` | the first error, linked to its log entry |
| timedOut | "Timed out — 30 seconds" | `semantic.warning` on `semantic.surface` | — |
| cancelled | "Cancelled" | `neutral.muted-text` on `semantic.surface` | — |

- The badge is inside a polite live region. A status change is announced once ("Sandbox run
  succeeded").
- Polling runs every 1 s while the panel shows an unfinished run, using `If-None-Match`. It stops
  when the run finishes, the panel closes or the tab is hidden, and resumes when the tab is visible
  again.
- Errors use the existing `MessageDialog` patterns:
  - quota refusal: "You already have a run in progress." / "You can start another run in N
    minutes.";
  - "The sandbox is busy…" / "can't prepare this run…";
  - validation errors: "This revision has errors. Fix them before running it.", with the list of
    issues, as Generate SQL shows them.

### Result tab

- One disclosure group per table, named "Table `<name>`, N columns". It holds three tables (HTML
  `<table>` with `<caption>` and `<th scope="col">`):
  - **Columns**: name, type, nullable, default, identity;
  - **Constraints**: name, kind, columns, references and actions;
  - **Indexes**: name, columns, unique.
- Warnings from generation are shown above the result.
- An empty result says "The script created no tables."

### Log tab

An ordered list. Each entry shows its time, its kind (icon + text, never colour alone), the message,
and detail, hint and "line L, column C" when present. Error entries link to the line in the Script
tab. A cut log ends with "Log truncated at 64 KiB."

### Script tab

The exact script in a read-only `<pre>` with line numbers hidden from assistive technology. It has
a "Copy script" button with a polite "Copied" confirmation. The size, and the fingerprint as text,
are shown above it.

### History tab

The project's unexpired runs, newest first (FR-025). Each row shows the status badge, the
revision, the queued time, and an "Open" button that loads the run into the panel. The empty
state says "No runs in the last 24 hours."

An expired run opened from a link shows "This run has expired" (FR-024).

## 3. Keyboard

- All controls are reachable with Tab; the tabs use arrow keys (WAI-ARIA tabs pattern).
- Escape closes the panel and returns focus to the command that opened it.
- A run started from the keyboard moves focus to the panel heading.
