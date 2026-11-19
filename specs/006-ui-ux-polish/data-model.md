# Data model: UI/UX polish

**Feature**: [spec.md](spec.md) · **Research**: [research.md](research.md)

This feature adds no server data and changes no file or project format (FR-050, FR-051). It adds
three client-side structures: the change history (memory), and the recent projects and
preferences (the browser's `localStorage`, per signed-in user).

## 1. Change history (in memory; R1, R2)

Part of the editor store, next to `model`, `revision` and `savedRevision`.

| Field | Type | Rules |
| --- | --- | --- |
| `past` | list of `HistoryEntry` | at most 100 (FR-012); oldest dropped first |
| `future` | list of `HistoryEntry` | emptied by any new committed change |
| `groupDepth` | integer | > 0 while a transaction groups several dispatches into one entry |

`HistoryEntry`:

| Field | Type | Rules |
| --- | --- | --- |
| `model` | Model (frozen) | the model **before** the change (in `past`) or **after** (in `future`) |
| `revision` | integer | the revision that goes with that model, so clean/dirty follows (R1) |
| `label` | string | short phrase for the announcement, e.g. "rename table customer" (FR-013) |
| `selection` | Selection or null | restored with the model when its target still exists |

**Transitions**

- **commit** (a dispatch that changes the model and isn't view-only, outside a group, or the end of
  the outermost group): push `{model, revision, label, selection}` of the state before the change
  to `past`; clear `future`; trim `past` to 100.
- **undo** (`past` not empty, not read-only): push the current state to `future`; restore the last
  `past` entry's model, revision and selection; re-run validation; announce "Undid: <label>".
- **redo** (`future` not empty, not read-only): the mirror of undo; announce "Redid: <label>".
- **reset** (`load()`: open, new, restore, reload after a conflict; page reload): `past` and
  `future` emptied (FR-015).
- **view-only commands** (pan, zoom) and **selection or focus changes** never create entries
  (FR-010).

**Clean and dirty**: `revision !== savedRevision` as today. Undoing to the entry whose revision equals
`savedRevision` shows the model as saved; any other undo or redo shows it as unsaved, and autosave
saves it like any change (FR-015).

## 2. Recent projects (`localStorage`; R11)

Key: `schemaforge:v1:recent:<userId>` (the token's subject; never the email).

| Field | Type | Rules |
| --- | --- | --- |
| `entries` | list of `{ projectId: string, openedAt: string (ISO 8601) }` | newest first; unique by `projectId`; at most 20 stored |

- **record**: when a server project's route resolves and the project opens, move or insert it at
  the front with the current time.
- **show**: the first 4 entries whose `projectId` is in the loaded, non-archived project list
  (FR-034); the rest are ignored, not deleted (a project may be restored).
- **invalid or unreadable value**: treated as empty and overwritten on the next record.

## 3. Preferences (`localStorage`; R11)

Key: `schemaforge:v1:prefs:<userId>`.

| Field | Type | Default | Rules |
| --- | --- | --- | --- |
| `dashboardSort` | `"lastEdited" \| "name" \| "created"` | `"lastEdited"` | FR-032 |
| `dashboardDirection` | `"asc" \| "desc"` | `"desc"` for dates, `"asc"` for name | FR-032 |
| `propertiesSections` | map of section ID → `"open" \| "closed"` | all open | FR-028; IDs `columns`, `keys`, `indexes`, `relationships` |

Unknown fields are ignored; an unreadable value falls back to the defaults. Signed out (local
model), preferences use the key `schemaforge:v1:prefs:local`, and recents aren't kept.

## 4. Unchanged

The canonical model, its file format, layout section and the projects, sandbox and engine APIs are
unchanged. The design tokens gain values (R9); that is a build-time asset, not data.
