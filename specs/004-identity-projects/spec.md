# Feature Specification: User Accounts and Server-Saved Projects (MVP 2)

**Feature Branch**: `004-identity-projects`

**Created**: 2026-11-10

**Status**: Draft

**Input**: User description: "User accounts and server-saved projects for SchemaForge (MVP 2). Users sign up and sign in with email and password (local accounts; passwords hashed, rate-limited sign-in, JWT access tokens via the API gateway). Signed-in users see a project dashboard (follow the SchemaForge reference dashboard: navy header, quick-action cards, search) where they create, rename, duplicate, archive and open projects. Opening a project loads its model in the editor; saving stores a new revision on the server with the expected revision number, and a stale save is refused with a conflict the user can resolve (reload or save as copy). Autosave after edits. Users can list revisions and restore an earlier one with confirmation. Every project read and write is authorized on the server for its owner; another user's project ID is never accepted. Identity and project data are owned by separate .NET services, each with its own PostgreSQL database and login role in the local Compose stack; the gateway authenticates users but each service authorizes itself. Local-file save/open from MVP 1 keeps working. Out of scope: sharing projects with other users, SSO/Entra ID, password reset by email, the SQL sandbox."

## Clarifications

### Session 2026-11-10

- Q: Where does the browser keep the sign-in credentials? → A: The short-lived access credential is held only in page memory; the renewal credential is in a cookie page scripts cannot read (HttpOnly, Secure, SameSite=Strict, limited to the renewal path); nothing is put in localStorage or sessionStorage.
- Q: Does a save whose model is identical to the latest revision create a new revision? → A: No; it reports "Saved" and stores nothing (only an explicit, confirmed restore of the latest revision creates an identical revision).
- Q: What does the app show at its address for signed-in and signed-out users, and can a project be linked? → A: Signed out, the editor for local files as in MVP 1 (with Sign in / Sign up); signed in, the dashboard; each server project has its own link, which asks a signed-out user to sign in and then opens it.
- Q: How is sign-up rate-limited? → A: At most 5 sign-up attempts per client per hour; further attempts are refused with "try again later".
- Q: Are unsaved server-project edits kept anywhere besides the open tab? → A: No; they stay in page memory only (as in MVP 1), never in browser storage; closing or reloading the tab with unsaved changes warns first.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Create an account and sign in (Priority: P1)

A new user signs up with an email address and a password, is signed in straight away, and can
sign out and back in later. Wrong credentials and repeated guessing are refused without revealing
whether an account exists.

**Why this priority**: Every server-saved feature depends on knowing who the user is. Without
accounts there are no owned projects.

**Independent Test**: Sign up with a new email, sign out, sign in again, and confirm the signed-in
state; then try a wrong password repeatedly and confirm the attempts are slowed down and the
messages never reveal whether the email is registered.

**Acceptance Scenarios**:

1. **Given** an email that has no account, **When** the user signs up with it and a password that
   meets the password rules, **Then** the account is created and the user is signed in.
2. **Given** an email that already has an account, **When** someone signs up with it, **Then** no
   second account is created and the response does not reveal more than a sign-up with a new email
   would (see Edge Cases).
3. **Given** a registered user, **When** they sign in with the right email and password, **Then**
   they are signed in; **When** the password is wrong or the email unknown, **Then** they see the
   same generic "email or password is incorrect" message.
4. **Given** repeated failed sign-ins for one email or from one client, **When** the limit is
   reached, **Then** further attempts are refused for a cooling-off period, even with the right
   password, and the user is told to wait.
5. **Given** a signed-in user, **When** they sign out, **Then** their session ends on that device:
   the renewal credential stops working at once, the browser discards the access credential in
   every open tab of the app, and server-saved projects can no longer be read from that browser.

---

### User Story 2 - Create and open server-saved projects from a dashboard (Priority: P1)

A signed-in user lands on a project dashboard: a navy header, quick-action cards (new project,
open a local file, import a local file as a project) and a searchable list of their projects. They
create a project, rename it, duplicate it, archive it, and open it in the editor.

**Why this priority**: The dashboard is where server-saved work starts; together with saving it
forms the MVP 2 core.

**Independent Test**: As a signed-in user, create a project, rename it, duplicate it, archive the
copy, search for the original by part of its name, and open it in the editor.

**Acceptance Scenarios**:

1. **Given** a signed-in user with no projects, **When** they open the dashboard, **Then** they see
   the quick-action cards, an empty-state message, and nobody else's projects.
2. **Given** the dashboard, **When** the user chooses "New project" and enters a name, **Then** a
   project with an empty model exists and opens in the editor.
3. **Given** a project, **When** the user renames it, **Then** the new name shows on the dashboard
   and in the editor header.
4. **Given** a project, **When** the user duplicates it, **Then** a new project named "<name>
   (copy)" exists with the same model as the original's latest revision and its own, new revision
   history.
5. **Given** a project, **When** the user archives it, **Then** it disappears from the default list,
   appears under "Archived", and can be restored to the default list.
6. **Given** several projects, **When** the user types in the search box, **Then** the list shows
   only projects whose names contain the text, ignoring case.
7. **Given** a local SchemaForge file, **When** the user chooses "Import file", **Then** a new
   project is created from it, using the same file checks as opening a local file (MVP 1).

---

### User Story 3 - Save, autosave and resolve conflicts (Priority: P1)

Working on a server-saved project, the user's changes are saved to the server as new revisions,
by hand and automatically shortly after they stop editing. If the project changed on the server
since they loaded it (for example in another tab), the save is refused and they choose to reload
the server version or save their version as a new project.

**Why this priority**: Saving without silently overwriting other work is the main promise of
server-saved projects.

**Independent Test**: Open the same project in two tabs, save a change in the first, then save a
different change in the second; confirm the second save is refused and that both "reload" and
"save as copy" leave no work lost.

**Acceptance Scenarios**:

1. **Given** an open server project at revision N, **When** the user saves, **Then** the server
   stores revision N+1 and the editor shows "Saved" with the time.
2. **Given** unsaved edits, **When** the user stops editing for the autosave delay, **Then** the
   changes are saved as a new revision without any action from the user.
3. **Given** an open project at revision N while the server already has revision N+1, **When** the
   user's save arrives, **Then** it is refused with a conflict and nothing is overwritten.
4. **Given** a refused save, **When** the user chooses "Reload", **Then** the editor shows the
   server's latest revision (after confirming that their unsaved changes will be discarded).
5. **Given** a refused save, **When** the user chooses "Save as copy", **Then** a new project is
   created with their version and opens in the editor; the original project is unchanged.
6. **Given** the server is unreachable, **When** a save or autosave fails, **Then** the editor says
   the changes are not saved yet, keeps them, retries, and never shows "Saved" for them.

---

### User Story 4 - Browse and restore revisions (Priority: P2)

The user lists a project's revisions (number, time, whether it was an autosave) and restores an
earlier one after confirming. Restoring adds a new revision with the old content, so nothing in the
history is lost.

**Why this priority**: Recovery from mistakes; valuable but not needed to start using projects.

**Independent Test**: Save three revisions, restore the first with confirmation, and confirm the
editor shows its content and the list now has a fourth revision.

**Acceptance Scenarios**:

1. **Given** a project with several revisions, **When** the user opens the revision list, **Then**
   they see every revision, newest first, with its number, time and kind (create, import,
   duplicate, manual, autosave or restore).
2. **Given** the list, **When** the user chooses to restore revision K and confirms, **Then** a new
   revision with K's content becomes the latest and loads in the editor.
3. **Given** the confirmation, **When** the user cancels, **Then** nothing changes.
4. **Given** unsaved edits, **When** the user restores a revision, **Then** they are warned that the
   unsaved edits will be discarded before anything happens.

---

### User Story 5 - Nobody can reach another user's projects (Priority: P1)

Every project read and write is checked on the server for the project's owner. Using another
user's project ID — in the address bar, a crafted request, or a stale link — never shows or changes
that project.

**Why this priority**: A data leak between accounts would make the feature unusable; it is a
non-negotiable constitutional rule (IV.2).

**Independent Test**: With two accounts, take a project ID of account A and try every project
operation as account B; all must be refused the same way as for a project that doesn't exist.

**Acceptance Scenarios**:

1. **Given** user B and a project ID owned by user A, **When** B tries to open, save, rename,
   duplicate, archive, list revisions or restore, **Then** every attempt is refused as "not found"
   and A's project is unchanged.
2. **Given** no valid sign-in, **When** any project operation is attempted, **Then** it is refused
   as "not signed in".
3. **Given** a request that reaches a project or identity service directly, without the gateway,
   **When** it carries no valid proof of the user, **Then** the service refuses it.

---

### User Story 6 - Local files keep working (Priority: P2)

Opening and saving local files works exactly as in MVP 1, signed in or not. A signed-out visitor
can still use the editor with local files.

**Why this priority**: MVP 1 users must not lose what they have.

**Independent Test**: Signed out, create a model, save it locally, reopen it; signed in, do the
same while a server project exists.

**Acceptance Scenarios**:

1. **Given** a signed-out user, **When** they open the editor, **Then** they can design, save to a
   local file and open a local file as in MVP 1.
2. **Given** a signed-in user editing a server project, **When** they choose "Save to file",
   **Then** a local file is written and the server project is unchanged.

---

### Edge Cases

- **Email case and spaces**: emails are compared case-insensitively after trimming surrounding
  spaces; `Ana@Example.com` and `ana@example.com` are the same account.
- **Sign-up with an existing email**: no second account; the user sees "This email can't be used
  to create an account. If it's yours, sign in." (local accounts without email delivery can't hide
  this completely; sign-up is rate-limited (FR-004) to slow down probing).
- **Saving an unchanged model**: if the model equals the latest revision, the save stores nothing
  and the editor shows "Saved"; autosave never adds identical revisions.
- **Project link while signed out**: opening a project's link asks the user to sign in, then opens
  that project (or "not found" if it isn't theirs).
- **Session expiry while editing**: the edits stay in the editor; the user is asked to sign in
  again, and after signing in the save continues (or conflicts normally).
- **Two tabs autosaving**: the second tab's autosave conflicts like a manual save; autosave never
  overwrites.
- **Conflict during autosave**: autosave stops and the conflict dialog appears; no further
  autosaves until it is resolved.
- **Archived project opened from an old link**: it opens read-only with a banner and a "Restore to
  list" action; saving and autosave are off until it is restored.
- **Duplicate names**: allowed (projects are identified by ID); the dashboard shows the last
  modified time to tell them apart.
- **Very large model**: the 10 MB file limit from MVP 1 applies to every saved revision; a larger
  save is refused with a clear message and nothing is stored.
- **Restoring the latest revision**: allowed; it creates a new identical revision only if the user
  confirms.
- **Deleted or disabled account**: out of scope for this feature (no account deletion UI).

## Requirements *(mandatory)*

### Functional Requirements

**Accounts and sign-in**

- **FR-001**: Users MUST be able to create a local account with an email address and a password.
  Emails MUST be unique case-insensitively (after trimming surrounding whitespace) and MUST be a
  syntactically valid address.
- **FR-002**: Passwords MUST be at least 12 and at most 128 characters, MUST NOT be on a list of
  commonly used or breached passwords, and MUST NOT be stored or logged in a recoverable form
  (stored only as a salted, slow hash). There are no composition rules (OWASP ASVS L2 / NIST
  800-63B).
- **FR-003**: Sign-in MUST answer wrong password and unknown email identically. The status and
  body are the same apart from the correlation ID. Both cases do the same password-hashing work,
  so their median response times, over 50 attempts each, differ by less than 20 %.
- **FR-004**: Sign-in MUST be rate-limited per email and per client: after 5 failed attempts within
  15 minutes for an email, further attempts for that email are refused for 15 minutes; per client,
  after 20 failed attempts within 15 minutes. The user is told to wait, without confirming the
  account exists. Sign-up MUST be limited to 5 attempts per client per hour; further attempts are
  refused with "try again later". These numbers are the defaults of the local stack. Automated
  test runs may raise the two per-client limits through settings; the per-email limit is fixed.
- **FR-005**: A successful sign-in MUST give the browser a short-lived access credential that the
  API gateway checks on every project request; signing out MUST end the session on that device.
  The access credential lasts 15 minutes and is renewed silently while the user stays active; a
  session ends after 7 days without activity, or at sign-out. **Activity** means user input in the
  app (a key press, a pointer press or a touch). An open but untouched tab does not count. The
  browser renews ahead of expiry only if there was input in the last 15 minutes; otherwise the
  access credential lapses and is renewed by the next request the user causes. So a forgotten tab
  does not keep a session alive. The access credential MUST be held
  only in page memory; the renewal credential MUST be kept in a cookie that page scripts cannot
  read (HttpOnly, Secure, SameSite=Strict, limited to the renewal path). No credential is stored in
  localStorage or sessionStorage.
- **FR-006**: The editor MUST show the signed-in user's email and a sign-out action in the header;
  signed out, it MUST show "Sign in" and "Sign up".
- **FR-007**: Signed out, the app's address MUST open the editor for local files as in MVP 1;
  signed in, it MUST open the dashboard. Each server project MUST have its own link; opening it
  signed out asks the user to sign in and then opens the project.

**Dashboard and project management**

- **FR-010**: Signed-in users MUST land on a dashboard that follows the SchemaForge visual style:
  navy header with the product name and user menu, quick-action cards ("New project", "Open local
  file", "Import file"), a search box and the project list. It MUST meet WCAG 2.2 AA and use only
  design tokens (Constitution VIII).
- **FR-011**: The project list MUST show each project's name, last modified time and latest
  revision number, newest first, and MUST contain only the signed-in user's projects.
- **FR-012**: Users MUST be able to create a project (name 1–100 characters after trimming), which
  starts with revision 1 holding an empty model.
- **FR-013**: Users MUST be able to rename a project; renaming does not create a model revision.
- **FR-014**: Users MUST be able to duplicate a project: the copy gets the original's latest model
  as its revision 1, the name "<name> (copy)", and its own history.
- **FR-015**: Users MUST be able to archive a project and restore an archived project to the
  default list. Archived projects are hidden from the default list and shown under "Archived".
- **FR-016**: Search MUST filter the user's projects by name, case-insensitively, as the user types.
- **FR-017**: "Import file" MUST create a project from a local SchemaForge file, refusing files by
  the same rules as opening a local file in MVP 1 (size, Unicode, structure, format version).

**Editing, saving and conflicts**

- **FR-020**: Opening a project MUST load its latest revision into the editor and record that
  revision number as the base for the next save.
- **FR-021**: Saving MUST send the model and the base revision number; the server MUST store a new
  revision (base + 1) only if the base equals the project's latest revision, atomically.
- **FR-022**: A save whose base is not the latest revision MUST be refused with a conflict
  (Constitution III.6: 409) and MUST change nothing on the server.
- **FR-023**: On a conflict the editor MUST offer "Reload" (discard local changes after
  confirmation and load the latest revision) and "Save as copy" (create a new project from the
  local model and open it). Until the user chooses, the local changes MUST stay in the editor.
- **FR-024**: The editor MUST autosave a server project after the user has stopped editing for
  3 seconds, and at least every 60 seconds during continuous editing. Autosave MUST use the same
  revision check as a manual save. Every successful save, manual or automatic, of a model that
  differs from the latest revision creates a revision; a save of an identical model stores nothing
  and reports "Saved". All revisions are kept.
- **FR-025**: The editor MUST show the save state at all times: "Saved <time>", "Saving…",
  "Unsaved changes", or "Not saved — retrying" when the server can't be reached; it MUST retry
  with back-off and MUST warn before the tab is closed or reloaded with unsaved changes (MVP 1
  guard). Unsaved edits are kept in page memory only, never in browser storage.
- **FR-026**: Every saved revision MUST pass the same document checks as a local file in MVP 1
  (10 MB, Unicode, structure, format version) on the server; a refused save stores nothing.
- **FR-027**: Saving MUST NOT run validation-blocking rules: models with validation errors save,
  as in MVP 1.

**Revisions**

- **FR-030**: Users MUST be able to list a project's revisions, newest first, with number,
  creation time and kind (create, import, duplicate, manual, autosave or restore).
- **FR-031**: Users MUST be able to restore a revision after confirming; restoring MUST create a
  new latest revision with that revision's model, subject to the same revision check as a save.
  Existing revisions are never changed or removed by a restore.

**Authorization and service boundaries**

- **FR-040**: Every project read and write MUST be authorized by the service that owns projects,
  for the project's owner (Constitution IV.2). A project ID that doesn't belong to the user MUST be
  answered exactly like an unknown ID ("not found"); a client-supplied project or owner ID is
  never proof of access.
- **FR-041**: Requests without a valid sign-in MUST be refused before any project data is read.
- **FR-042**: The API gateway MUST authenticate users (check their access credential) before
  forwarding a protected request, and MUST pass the user's access credential on unchanged; it
  never sends an identity of its own making. Each service MUST verify the caller and the user's
  credential itself and MUST NOT rely on the gateway alone (Constitution IV.1).
- **FR-043**: Account data and project data MUST be owned by separate services, each with its own
  database and its own database login; neither service may read the other's database
  (Constitution II.2).
- **FR-044**: Public APIs MUST be versioned under `/api/v1`, described in OpenAPI 3.1 documents
  in `packages/contracts`, and used by the editor through generated clients (Constitution III).
- **FR-045**: Security-relevant events MUST be logged without secrets or passwords: sign-up,
  sign-in success and failure, rate-limit refusals, sign-out, and refused project access
  (Constitution VII.2).

**Local stack**

- **FR-050**: The identity service, the project service and their two databases MUST run in the
  local Compose stack started by the same command as before, on internal networks only; only the
  gateway and web stay published on 127.0.0.1.
- **FR-051**: The stack MUST still start without a `.env` file and without committed secrets
  (feature 002 FR-022, Constitution IV.7): database credentials and token-signing keys are
  generated locally, never committed.
- **FR-052**: Both new services MUST meet the stack's hardening, health, logging and telemetry
  rules (features 002 and 003): non-root, read-only root filesystem, capabilities dropped,
  `/health/live` and `/health/ready`, JSON logs with correlation IDs, OpenTelemetry traces and
  metrics to the collector.
- **FR-053**: Local-file save and open from MVP 1 MUST keep working unchanged, signed in or not.

### Key Entities

- **User account**: email (unique, case-insensitive), password hash, created time, sign-in
  throttling state. Owned by the identity service.
- **Session**: proof that a user signed in on a device; a 15-minute access credential (page memory
  only) renewed through an HttpOnly cookie while active. Ends on sign-out or after 7 days without
  activity.
- **Project**: ID, owner (user ID), name, archived flag, created and last modified times, latest
  revision number. Owned by the project service.
- **Revision**: project ID, number (1, 2, 3, … per project, no gaps), model document, created
  time, kind (create, import, duplicate, manual, autosave, restore). Revision 1 is always
  create, import or duplicate. Immutable once stored.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new user can sign up and reach their dashboard in under 1 minute.
- **SC-002**: 100 % of attempts to read or change another user's project are refused, and the
  refusal is indistinguishable from a request for a project that doesn't exist (verified with two
  accounts across every project operation).
- **SC-003**: 0 lost edits: in every conflict scenario (two tabs, autosave versus manual save,
  session expiry), either the server keeps the other change and the user's version is offered as
  reload-or-copy, or the user's change is saved; no revision is ever silently overwritten.
- **SC-004**: After the user stops editing, the change is saved to the server within 5 seconds in
  95 % of cases on the local stack.
- **SC-005**: Opening a project of 100 tables and 1,000 columns shows the model in the editor
  within 2 seconds (95th percentile, local stack).
- **SC-006**: After 5 failed sign-ins for one email, 100 % of further attempts within the
  cooling-off period are refused, and sign-in messages never differ between existing and unknown
  emails.
- **SC-007**: The dashboard and sign-in pages have 0 automated WCAG 2.2 AA violations and every
  action is reachable by keyboard.
- **SC-008**: 100 % of MVP 1 local-file tests still pass, signed in and signed out.
- **SC-009**: Restoring a revision never removes or changes an existing revision (history only
  grows).

## Assumptions

- **Reference dashboard**: no reference design file exists in the repository; the dashboard
  follows the existing design tokens (navy header `brand.navy`, gold accents) and the description's
  elements (quick-action cards, search). A reference image can refine it during implementation.
- **Technology** (from the description and the README's architecture): identity and project
  services are .NET services, each with its own PostgreSQL database and login role; access tokens
  are JWTs checked by the existing API gateway. These are recorded in the plan and ADRs, not
  decided here.
- **No email delivery**: no email verification and no password reset by email in this feature;
  accounts are usable right after sign-up.
- **One owner per project**: no sharing, teams or roles; collaboration comes later.
- **Model format**: projects store the canonical-schema v1 document from MVP 1, including layout.
- **SQL export (feature 003)** works on server projects as on local models; it uses the model
  shown in the editor.
- **Out of scope**: sharing, SSO/Entra ID, password reset by email, account deletion, the SQL
  sandbox, real-time collaboration.
