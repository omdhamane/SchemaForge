# Feature Specification: UI tweaks bundle

**Feature Branch**: `009-ui-tweaks`

**Created**: 2026-12-07

**Status**: Draft

**Input**: User description: "UI tweaks bundle: (1) Stop SF-V004 warning for uppercase/mixed-case names (e.g. "Customer"); keep it for reserved keywords and special characters. Update the editor, the Python engine and the fixtures so both agree. (2) Hover and keyboard-focus tooltips on tables, columns and relationships, showing their key details. Esc closes them. (3) Make the canvas minimap 40% smaller. (4) Collapse buttons for the left and right side panels. (5) Change "Project" to "Schema" in the UI text only."

## Clarifications

### Session 2026-12-07

- Q: Should a tooltip appear right away on hover, or after a delay? → A: After a 500 ms hover delay; immediately on keyboard focus.
- Q: Should the collapsed/expanded state of the side panels survive a reload? → A: Yes, remembered per browser.
- Q: What should the "needs quoting" message say now that mixed case is allowed? → A: `needs quoting (use letters, digits, _)`.
- Q: Does the "Schema" rename cover page titles and accessible labels? → A: Yes, all visible and accessible UI text.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - No quoting warning for mixed-case names (Priority: P1)

A modeler names a table "Customer" or a column "firstName". Today the editor and the schema engine
both raise warning SF-V004 ("needs quoting"), which reads as noise because the name is valid and
SchemaForge quotes it in the generated SQL anyway. After this change, letter case alone no longer
raises SF-V004. Names that are reserved words (for example "user", "Order") or that contain
characters other than letters, digits, `_` and `$` (for example "order line", "price-€") still
raise it.

**Why this priority**: it changes validation output shared by two components and their contract
fixtures; if the editor and the engine disagree, users see different issue lists in different
places.

**Independent Test**: validate a schema containing "Customer", "firstName", "Order", "order line"
in the editor and in the engine; both report SF-V004 for "Order" and "order line" only.

**Acceptance Scenarios**:

1. **Given** a table named "Customer", **When** the schema is validated, **Then** no SF-V004
   issue is reported for it in the editor or by the engine.
2. **Given** a table named "Order" (reserved word, mixed case), **When** validated, **Then**
   SF-V004 "reserved word" is reported by both.
3. **Given** a column named "unit price" or "2fa", **When** validated, **Then** SF-V004 "needs
   quoting" is reported by both.
4. **Given** a table named "Customer", **When** SQL is generated, **Then** the name is still
   written as the quoted identifier `"Customer"` (generated SQL is unchanged).

---

### User Story 2 - Tooltips for tables, columns and relationships (Priority: P2)

A modeler hovers over, or moves keyboard focus to, a table, a column or a relationship on the
canvas and sees a small tooltip with its key details, without opening the properties panel.
Pressing Esc closes the tooltip.

**Why this priority**: speeds up reading a diagram; additive, no data changes.

**Independent Test**: hover and Tab to each of the three element kinds; check the tooltip text
and that Esc closes it.

**Acceptance Scenarios**:

1. **Given** a table on the canvas, **When** the pointer rests on its header or it receives
   keyboard focus, **Then** a tooltip shows the table name, column count, primary key columns and
   relationship count, followed by a short summary of each relationship (up to 5), so keyboard users
   reach relationship details through the focused table.
2. **Given** a column row, **When** hovered or focused, **Then** a tooltip shows the column
   name, data type, nullability, and whether it is part of the primary key or a foreign key.
3. **Given** a relationship line, **When** hovered or focused, **Then** a tooltip shows the
   child and parent tables with their columns, the cardinality, and the on-delete / on-update
   actions.
4. **Given** an open tooltip, **When** the user presses Esc, **Then** the tooltip closes and
   focus and selection stay where they were.
5. **Given** an open tooltip, **When** the pointer leaves or focus moves away, **Then** it
   closes.

---

### User Story 3 - Collapsible side panels (Priority: P2)

A modeler with a small screen collapses the left Modeling Tools panel and/or the right
properties panel to give the canvas more room, and expands them again later.

**Why this priority**: more canvas space on laptop screens.

**Independent Test**: click each collapse button, check the panel is hidden and the canvas
widens; click again to expand.

**Acceptance Scenarios**:

1. **Given** the editor, **When** the user activates the left panel's collapse button, **Then**
   the left panel collapses to a narrow strip holding an expand button, and the canvas widens.
2. **Given** the editor, **When** the user activates the right panel's collapse button, **Then**
   the same happens for the right panel.
3. **Given** a collapsed panel, **When** the user activates its expand button, **Then** the panel
   is shown again with its previous content.
4. **Given** either button, **When** used with the keyboard, **Then** it works with Enter/Space
   and announces its expanded/collapsed state to assistive technology.

---

### User Story 4 - Smaller minimap (Priority: P3)

The canvas minimap takes 40% less width and height, so it covers less of the diagram.

**Independent Test**: measure the minimap; width and height are 60% of the previous values.

**Acceptance Scenarios**:

1. **Given** the editor canvas, **When** it is shown, **Then** the minimap's width and height are
   each 60% of their previous size, and it still shows and navigates the whole diagram.

---

### User Story 5 - "Schema" instead of "Project" in the UI (Priority: P3)

Users see "Schema" / "Schemas" wherever the interface said "Project" / "Projects" (headings,
buttons, menu items, breadcrumbs, dialogs, empty states, messages, accessible labels).

**Independent Test**: browse the dashboard, editor, dialogs and menus; no visible or accessible
text says "Project".

**Acceptance Scenarios**:

1. **Given** the dashboard, **When** it loads, **Then** headings, buttons and empty states say
   "Schema(s)" not "Project(s)".
2. **Given** any UI text change, **Then** URLs, API paths, contract field names (e.g.
   `projectId`), stored data and code identifiers are unchanged.

### Edge Cases

- Mixed-case names that are reserved words ("Select", "USER") still get SF-V004 "reserved word".
- Names with non-ASCII letters ("Café") still get SF-V004 "needs quoting" (special characters are
  any character outside ASCII letters, digits, `_`, `$`).
- A name starting with a digit still gets SF-V004.
- Two tables "Customer" and "customer" still get SF-V001 (duplicate, case-insensitive); unchanged.
- Tooltip on an element near the canvas edge stays inside the viewport.
- Tooltips do not appear during a drag (move table or create relationship).
- Collapsing a panel while an item in it has focus moves focus to the expand button.
- Collapsing the right panel does not clear the current selection.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: SF-V004 MUST NOT be reported for a name whose only reason to need quoting is that
  it contains uppercase letters.
- **FR-002**: SF-V004 MUST still be reported, with the existing "reserved word" message, for a
  name whose case-insensitive form is a pinned reserved keyword.
- **FR-003**: SF-V004 MUST still be reported, with a "needs quoting" message, for a name that
  starts with a digit or `$`, or contains any character other than ASCII letters, digits, `_` and
  `$`. The message is `<Label> name "<name>" needs quoting (use letters, digits, _)`.
- **FR-004**: The editor and the schema engine MUST report identical SF-V004 results for every
  shared contract fixture; fixtures MUST be updated to the new rule.
- **FR-005**: Generated SQL MUST be unchanged: names containing uppercase letters remain quoted.
- **FR-006**: Tables, columns and relationships on the canvas MUST show a tooltip with their key
  details (as in User Story 2) on pointer hover and on keyboard focus.
- **FR-006a**: A tooltip MUST appear after the pointer rests on the element for 500 ms, and
  immediately when the element receives keyboard focus.
- **FR-007**: Esc MUST close an open tooltip without changing selection or focus; the tooltip
  also closes on pointer leave and blur.
- **FR-008**: Tooltip content MUST be exposed to assistive technology (WCAG 2.2 SC 1.4.13:
  dismissible, hoverable, persistent).
- **FR-009**: The minimap's width and height MUST each be reduced by 40%.
- **FR-010**: The left and right side panels MUST each have a collapse/expand button with an
  accessible name and expanded state; collapsing gives the space to the canvas. Each panel's state MUST be remembered in the browser
  and restored on reload.
- **FR-011**: User-facing text MUST use "Schema"/"Schemas" in place of "Project"/"Projects"
  (visible text, accessible names, page titles). Code identifiers, routes, API paths, contracts,
  stored data and documentation MUST NOT change.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For a schema using only mixed-case plain names (e.g. "Customer", "OrderLine"), the
  issue list shows 0 SF-V004 warnings, in both the editor and the engine.
- **SC-002**: 100% of shared validation fixtures give identical results in the editor and the
  engine.
- **SC-003**: A user can read a table's, column's or relationship's key details in one hover or
  one focus move, without opening the properties panel.
- **SC-004**: With both panels collapsed, the canvas gains at least the combined panel widths
  minus the collapsed strips.
- **SC-005**: The minimap covers 64% less canvas area (0.6 × 0.6 = 0.36 of the old area).
- **SC-006**: 0 occurrences of "Project" in user-facing text across the dashboard, editor,
  dialogs and menus.
- **SC-007**: Automated accessibility checks keep reporting 0 violations.

## Assumptions

- "Special characters" means anything outside ASCII letters, digits, `_` and `$` (with `$` not
  allowed first), matching PostgreSQL's unquoted identifier syntax apart from case.
- Minimap reduction applies to the default size; its position is unchanged.
- "UI text only" excludes docs, specs, ADRs, test names and code; tests that assert on UI text
  are updated to the new wording.
- Tooltips are canvas-only; panel and list items are out of scope.
- No contract version bump is needed: the canonical-schema format is unchanged; only the
  expected validation output of fixtures changes.
