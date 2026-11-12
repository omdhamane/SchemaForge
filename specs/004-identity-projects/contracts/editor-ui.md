# Contract: Editor UI for accounts, dashboard and server projects

The UI rules for US1 – US4 and US6 (FR-006, FR-007, FR-010 – FR-017, FR-020 – FR-031, FR-053).
Every view meets WCAG 2.2 AA, uses only design tokens (Constitution VIII), and is fully operable by
keyboard (SC-007). e2e journeys run axe on each view and state listed here.

## 1. Routes (research R12)

| Path | Signed out | Signed in | Title (`document.title`) |
|---|---|---|---|
| `/` | editor, local files (MVP 1 unchanged) | dashboard | "SchemaForge" / "Projects — SchemaForge" |
| `/sign-in` | sign-in page; `?next=/projects/<id>` is honoured only for same-origin paths that start with `/projects/` | redirect to `/` | "Sign in — SchemaForge" |
| `/sign-up` | sign-up page | redirect to `/` | "Create account — SchemaForge" |
| `/projects/<id>` | redirect to `/sign-in?next=…` | editor with the project; not found → "Project not found" page with "Back to projects" | "<project name> — SchemaForge" |
| `/editor` | editor, local files | editor, local files (header shows "Back to projects") | "SchemaForge" |
| anything else | "Page not found" with a link to `/` | same | "Page not found — SchemaForge" |

While the session is `unknown` (the first refresh is in flight), `/` and `/editor` show the
editor at once, so MVP 1 keeps working from the first key press; if the check then finds a
session, `/` switches to the projects page. Other routes show a neutral loading view for at most
3 s, after which the app continues as signed out. **As built** (verify run of 2026-11-10: a
loading view on `/` swallowed an early Ctrl+K in the MVP 1 keyboard test).

The web container serves the index page only for the app's routes (`/`, `/editor`, `/sign-in`,
`/sign-up`, `/projects/*`); any other unknown path stays a server 404 (feature 002).

## 2. Header (all signed-in views)

The header uses the `brand.navy` background with `brand.gold` focus and accents. It contains:

- the product name, which links to `/`;
- for a server project: the project name and the save status (§4);
- a user menu button labelled with the user's email. The menu has "Projects" and "Sign out".

Signed out, the header shows "Sign in" and "Sign up" links instead of the user menu (FR-006).

## 3. Dashboard (`/`, signed in)

**Quick-action cards**: a row of three cards, each a single button with an icon, a title and a
one-line description.

| Card | Action |
|---|---|
| New project | dialog: name (required, 1–100), Create / Cancel. Creates with kind `create` and opens the editor |
| Open local file | goes to `/editor` and runs the MVP 1 Open command |
| Import file | MVP 1 file picker. After the file checks pass, a name dialog prefilled with the file name without extension, then create with kind `import` |

**Search**: labelled "Search projects". It filters the visible list as the user types, by
case-insensitive substring match on the name (FR-016). Results are announced politely ("3
projects").

**View switch**: "Projects" / "Archived", a tab list with two tabs.

**List**: a table with the columns Name (a link to `/projects/<id>`), Last modified (relative time
with an absolute tooltip and `datetime`), and Revision. Each row has an actions menu:

- active projects: Open, Rename, Duplicate, Archive;
- archived projects: Open, Restore to list, Duplicate.

The table is sorted by last modified, newest first.

**States**:

| State | Shown |
|---|---|
| Loading | skeleton rows with `aria-busy` |
| Empty | "No projects yet. Create one or import a file." |
| Empty search | "No projects match "<text>"." |
| Error | "Projects couldn't be loaded." with Retry |

**Dialogs**:

- Rename: prefilled, validates 1–100.
- Archive: a confirmation naming the project.
- Duplicate: no dialog. It shows a toast "Created "<name> (copy)"" with an "Open" action.

## 4. Editor with a server project

**Save status**: a status region (`role="status"`, polite) next to the project name.

| State | Text | Icon |
|---|---|---|
| saved | "Saved HH:MM" | check |
| saving | "Saving…" | spinner (respects reduced motion) |
| dirty | "Unsaved changes" | dot |
| retrying | "Not saved — retrying" | warning; the text is the main signal, not the colour |
| conflict / refused | "Not saved" | warning (the dialog explains) |
| readOnly (archived) | "Archived — read-only" | archive |

**Commands**:

| Command | Behaviour |
|---|---|
| Save (Ctrl+S) | server save, kind `manual` |
| Save to file… | new; MVP 1 save-as to a local file; the server project is unchanged (US6 AS2) |
| Revision history… | opens the revision panel |
| Open / New (MVP 1) | ask about unsaved changes first, then leave the server project for `/editor` |

**Conflict dialog** (alertdialog), titled "This project changed elsewhere":

- Text: "Revision N was saved after you opened it. Your changes are still here."
- Buttons: **Reload latest**, which opens a second confirmation ("Discard your changes and load
  revision N?"), and **Save as copy**, the default focus.
- Escape closes the dialog without choosing. Autosave stays stopped, and the status shows
  "Not saved".

**Archived banner**: "This project is archived and read-only." with the button "Restore to list".
While archived, editing commands are disabled with the reason, and so are save and autosave.

**Refused document**: a MessageDialog with the server's reason message, using the same wording as
MVP 1's file messages.

**Session expired with unsaved edits**: a sign-in dialog over the editor, titled "Sign in to keep
saving". After a successful sign-in the pending save runs. Cancel keeps the editor open with the
status "Not saved".

## 5. Revision history panel

- A side panel (dialog semantics on small screens) listing revisions newest first: "Revision N",
  kind label (Created, Imported, Duplicated, Saved, Autosaved, Restored from K), and time.
- 50 per page, with "Show older".
- Each row has a "Restore" button, which opens a confirmation: "Restore revision K? It becomes a
  new revision; nothing is deleted." If there are unsaved changes, the text adds "Your unsaved
  changes will be discarded." (US4 AS4).
- After a restore, the editor loads the new revision and the list refreshes.

## 6. Sign-in and sign-up pages

- One centred card per page with an `h1` and labelled fields:
  - Email: `autocomplete="email"`;
  - Password: `autocomplete="current-password"` / `"new-password"`, with a show/hide toggle.
- Sign-up shows the rule "12 to 128 characters" as a description linked with
  `aria-describedby`.
- **Errors**:
  - shown under the field and in a summary at the top;
  - focus moves to the summary;
  - messages are those of [api.md](api.md) §3;
  - the 429 message counts down the minutes from `Retry-After`, updated once per minute.
- **Submit**: the button is disabled while the request is in flight, and pressing Enter submits.
  Forms use `fetch`, with no native `action` (CSP `form-action 'none'`, research R18).
- **Links**: "No account? Create one" and "Already have an account? Sign in".
