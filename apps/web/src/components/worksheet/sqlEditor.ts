/**
 * The SQL Worksheet's editor (feature 018; FR-051, FR-054; spike S2). CodeMirror 6 mounted in an
 * open shadow root: style-mod then uses constructed style sheets (adoptedStyleSheets), which the
 * page's `style-src 'self'` doesn't govern, instead of a `<style>` element it would block. The
 * label and help live inside the shadow root too, since aria-labelledby can't cross its boundary.
 *
 * - SQL highlighting and completion of keywords, tables and columns (PostgreSQL dialect).
 * - Line numbers, and a run marker in the gutter on each statement's first line (a click runs
 *   that statement); the statement at the cursor is highlighted.
 * - Mod-Enter runs the selection, or else the statement at the cursor. Tab indents, and Escape
 *   then Tab leaves the editor (CodeMirror's escape hatch).
 * - The completion list doesn't scroll (axe scrollable-region-focusable).
 * - `mark(position)` underlines where the gate or the database refused the query.
 * - One editor serves every worksheet tab: `load` swaps in the tab's own state (text, selection
 *   and undo history).
 *
 * Imported only when the worksheet opens, so the editor code isn't in the main bundle.
 */
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { bracketMatching, defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import {
  EditorState,
  Prec,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  drawSelection,
  EditorView,
  gutter,
  GutterMarker,
  keymap,
  lineNumbers,
  placeholder,
  type DecorationSet,
} from "@codemirror/view";
import {
  runTarget,
  splitStatements,
  statementAt,
  type Statement,
} from "@/app/worksheet/statements";

export interface SqlEditorOptions {
  doc: string;
  /** Table name → column names, for completion. */
  schema: Record<string, string[]>;
  label: string;
  help: string;
  onChange(doc: string): void;
  /** Run `sql`, which begins at offset `from` of the document. */
  onRun(target: { sql: string; from: number }): void;
}

export interface SqlEditor {
  focus(): void;
  /** Underlines the character at `offset` (UTF-16), or clears the mark with null. */
  mark(offset: number | null): void;
  /** Replaces the selection with `text` and puts the cursor after it. */
  insert(text: string): void;
  /** The selection, or else the statement at the cursor. */
  runTarget(): { sql: string; from: number };
  /** Shows the document of tab `key` (its saved state, or a new one from `doc`). */
  load(key: string, doc: string): void;
  /** Forgets the saved state of a closed tab. */
  forget(key: string): void;
  destroy(): void;
}

const setMark = StateEffect.define<number | null>();
const markStyle = Decoration.mark({ class: "cm-sf-refused" });

const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setMark)) continue;
      const offset = effect.value;
      const length = transaction.state.doc.length;
      if (offset === null || length === 0) {
        next = Decoration.none;
        continue;
      }
      const from = Math.min(Math.max(0, offset), length - 1);
      const line = transaction.state.doc.lineAt(from);
      const word = /^[\w$"]+/.exec(transaction.state.sliceDoc(from, line.to))?.[0].length ?? 1;
      next = Decoration.set([markStyle.range(from, Math.min(length, from + Math.max(1, word)))]);
    }
    return transaction.docChanged ? Decoration.none : next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** The document's statements, kept up to date. */
const statements = StateField.define<Statement[]>({
  create: (state) => splitStatements(state.doc.toString()),
  update: (value, transaction) =>
    transaction.docChanged ? splitStatements(transaction.state.doc.toString()) : value,
});

/** The statement the cursor is in (none while a range is selected). */
function currentStatement(state: EditorState): Statement | null {
  const range = state.selection.main;
  if (!range.empty) return null;
  return statementAt(state.field(statements), range.head);
}

const currentLine = Decoration.line({ class: "cm-sf-current" });

const highlight = EditorView.decorations.compute(["doc", "selection", statements], (state) => {
  const statement = currentStatement(state);
  if (!statement) return Decoration.none;
  const builder = new RangeSetBuilder<Decoration>();
  const first = state.doc.lineAt(statement.from).number;
  const last = state.doc.lineAt(Math.max(statement.from, statement.to)).number;
  for (let n = first; n <= last; n++) {
    const line = state.doc.line(n);
    builder.add(line.from, line.from, currentLine);
  }
  return builder.finish();
});

const SVG = "http://www.w3.org/2000/svg";

class RunMarker extends GutterMarker {
  constructor(readonly current: boolean) {
    super();
  }
  override eq(other: RunMarker) {
    return other.current === this.current;
  }
  override toDOM() {
    const span = document.createElement("span");
    span.className = this.current ? "cm-sf-run cm-sf-run-current" : "cm-sf-run";
    span.title = "Run this statement";
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 10 10");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", "M2 1.5v7l6-3.5z");
    svg.append(path);
    span.append(svg);
    return span;
  }
}

const runMarker = new RunMarker(false);
const currentRunMarker = new RunMarker(true);

function runGutter(onRun: SqlEditorOptions["onRun"]): Extension {
  return gutter({
    class: "cm-sf-run-gutter",
    markers: (view) => {
      const builder = new RangeSetBuilder<GutterMarker>();
      const current = currentStatement(view.state);
      let lastLine = -1;
      for (const statement of view.state.field(statements)) {
        const line = view.state.doc.lineAt(statement.from);
        if (line.number === lastLine) continue;
        lastLine = line.number;
        builder.add(line.from, line.from, statement === current ? currentRunMarker : runMarker);
      }
      return builder.finish();
    },
    lineMarkerChange: (update) => update.docChanged || update.selectionSet,
    initialSpacer: () => runMarker,
    domEventHandlers: {
      mousedown(view, line) {
        const statement = view.state
          .field(statements)
          .find((s) => view.state.doc.lineAt(s.from).from === line.from);
        if (!statement) return false;
        view.dispatch({ selection: { anchor: statement.from } });
        onRun({ sql: statement.text, from: statement.from });
        return true;
      },
    },
  });
}

/** Styles of the label and help, which sit outside `.cm-editor` (constructed: CSP allows it). */
const HOST_CSS = `
  :host { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .sf-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .sf-editor { flex: 1 1 auto; min-height: 0; display: flex; }
  .sf-editor > .cm-editor { flex: 1 1 auto; min-width: 0; }
  .sf-help { font: 0.75rem/1rem var(--font-sans, system-ui); color: var(--color-sf-muted-text, GrayText); margin: 0; padding: 0.25rem 0.75rem; border-top: 1px solid var(--color-sf-divider, GrayText); }
`;

const theme = EditorView.theme({
  "&": {
    background: "var(--color-surface, Canvas)",
    color: "var(--color-ink, CanvasText)",
    fontSize: "0.8125rem",
    height: "100%",
  },
  "&.cm-focused": {
    outline: "2px solid var(--color-focus-ring, Highlight)",
    outlineOffset: "-2px",
  },
  ".cm-content": {
    fontFamily: "var(--font-mono, ui-monospace, monospace)",
    caretColor: "var(--color-ink, CanvasText)",
  },
  ".cm-scroller": { overflow: "auto" },
  ".cm-gutters": {
    background: "var(--color-sf-surface-muted, Canvas)",
    color: "var(--color-sf-muted-text, GrayText)",
    border: "none",
    borderRight: "1px solid var(--color-sf-divider, GrayText)",
  },
  ".cm-sf-run-gutter .cm-gutterElement": {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: "1.25rem",
  },
  ".cm-sf-run": {
    display: "inline-flex",
    cursor: "pointer",
    color: "var(--color-sf-muted-text, GrayText)",
  },
  ".cm-sf-run svg": { width: "0.625rem", height: "0.625rem", fill: "currentColor" },
  ".cm-sf-run-current": { color: "var(--color-sf-teal-text, LinkText)" },
  ".cm-sf-run:hover": { color: "var(--color-sf-navy, LinkText)" },
  ".cm-sf-current": {
    background: "color-mix(in srgb, var(--color-sf-blue, Highlight) 8%, transparent)",
  },
  ".cm-sf-refused": {
    textDecoration: "underline wavy var(--color-error, red)",
    textUnderlineOffset: "3px",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { maxHeight: "none" },
});

export function mountSqlEditor(host: HTMLElement, options: SqlEditorOptions): SqlEditor {
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  root.replaceChildren();
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(HOST_CSS);
  root.adoptedStyleSheets = [sheet];

  const label = document.createElement("span");
  label.id = "sf-sql-label";
  label.className = "sf-label";
  label.textContent = options.label;
  const help = document.createElement("p");
  help.id = "sf-sql-help";
  help.className = "sf-help";
  help.textContent = options.help;
  const parent = document.createElement("div");
  parent.className = "sf-editor";
  root.append(label, parent, help);

  const target = (state: EditorState) => runTarget(state.doc.toString(), state.selection.main);
  const run = (view: EditorView) => {
    options.onRun(target(view.state));
    return true;
  };

  const extensions: Extension[] = [
    lineNumbers(),
    runGutter((t) => options.onRun(t)),
    history(),
    drawSelection(),
    bracketMatching(),
    closeBrackets(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    placeholder("SELECT …"),
    sql({ dialect: PostgreSQL, schema: options.schema, upperCaseKeywords: true }),
    autocompletion({ activateOnTyping: true, maxRenderedOptions: 8 }),
    statements,
    highlight,
    marks,
    theme,
    Prec.highest(keymap.of([{ key: "Mod-Enter", run, preventDefault: true }])),
    keymap.of([
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...historyKeymap,
      ...completionKeymap,
      indentWithTab,
    ]),
    EditorView.contentAttributes.of({
      "aria-labelledby": label.id,
      "aria-describedby": help.id,
    }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) options.onChange(update.state.doc.toString());
    }),
  ];
  const create = (doc: string) => EditorState.create({ doc, extensions });

  const view = new EditorView({ parent, root, state: create(options.doc) });
  const saved = new Map<string, EditorState>();
  let currentKey: string | null = null;

  return {
    focus: () => view.focus(),
    mark: (offset) => view.dispatch({ effects: setMark.of(offset) }),
    insert: (text) => {
      const range = view.state.selection.main;
      view.dispatch({
        changes: { from: range.from, to: range.to, insert: text },
        selection: { anchor: range.from + text.length },
        scrollIntoView: true,
        userEvent: "input",
      });
    },
    runTarget: () => target(view.state),
    load: (key, doc) => {
      if (key === currentKey) return;
      if (currentKey !== null) saved.set(currentKey, view.state);
      currentKey = key;
      view.setState(saved.get(key) ?? create(doc));
    },
    forget: (key) => {
      saved.delete(key);
    },
    destroy: () => {
      view.destroy();
      root.replaceChildren();
    },
  };
}
