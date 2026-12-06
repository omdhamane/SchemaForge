# Data model: UI tweaks bundle

No change to the canonical schema or any API model.

## Preferences (browser storage, `schemaforge:v1:prefs:<userId>`)

Adds one optional field to the existing `Preferences` object (feature 006, data-model §3):

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `panels.modelingTools` | `"expanded" \| "collapsed"` | `"expanded"` | Left panel |
| `panels.properties` | `"expanded" \| "collapsed"` | `"expanded"` | Right panel |

An unknown or unreadable value falls back to the default, as for the other fields.

## Canvas tooltip state (in memory)

`{ kind: "table" | "column" | "relationship", id: string, anchor: Element, via: "hover" | "focus" } | null`.
Only one tooltip is open at a time.

## Validation rule SF-V004 (changed)

| Condition (after the SF-V002/V003/V006 guards) | Result |
| --- | --- |
| lowercase(name) ∈ reserved keywords | warning, `<Label> name "<name>" is a reserved word and must be quoted` |
| name doesn't match `^[A-Za-z_][A-Za-z0-9_$]*$` | warning, `<Label> name "<name>" needs quoting (use letters, digits, _)` |
| otherwise (including mixed case) | no issue |
