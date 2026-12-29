/**
 * The SQL Worksheet's editor (features 018, 019; FR-051, FR-054; spike S2). CodeMirror 6 mounted in an
 * open shadow root: style-mod then uses constructed style sheets (adoptedStyleSheets), which the
 * page's `style-src 'self'` doesn't govern, instead of a `<style>` element it would block. The
 * label and help live inside the shadow root too, since aria-labelledby can't cross its boundary.
 *
 * - SQL highlighting and completion of keywords, tables and columns (PostgreSQL dialect).
 * - Mod-Enter runs the selection, else the statement at the cursor; Tab indents, and Escape then
 *   Tab leaves the editor (CodeMirror's escape hatch).
 * - Feature 019: a run marker in the gutter on each statement's first line (pointer; the keyboard
 *   path is Mod-Enter), the statement at the cursor highlighted, `insert` for the explorer and
 *   `setDoc` when the worksheet tab changes.
 * - The completion list doesn't scroll (axe scrollable-region-focusable).
 * - `mark(position)` underlines where the gate or the database refused the query.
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
  RangeSet,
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
import { splitStatements, statementAt, type Statement } from "@/app/worksheet/statements";

/** The text to run and its offset in the document. */
export interface RunTarget {
  sql: string;
  offset: number;
}

export interface SqlEditorOptions {
  doc: string;
  /** Table name → column names, for completion. */
  schema: Record<string, string[]>;
  label: string;
  help: string;
  onChange(doc: string): void;
  onRun(target: RunTarget): void;
}

export interface SqlEditor {
  focus(): void;
  /** Underlines the character at `offset` (UTF-16), or clears the mark with null. */
  mark(offset: number | null): void;
  /** Replaces the selection with `text` and focuses the editor. */
  insert(text: string): void;
  /** The selection if any, else the statement at the cursor, else the whole document. */
  runTarget(): RunTarget;
  /** Replaces the document (another worksheet tab), with a fresh undo history. */
  setDoc(doc: string): void;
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

/** Statements of the document, recomputed when it changes. */
const statements = StateField.define<Statement[]>({
  create: (state) => splitStatements(state.doc.toString()),
  update: (value, tr) => (tr.docChanged ? splitStatements(tr.state.doc.toString()) : value),
});

const currentLine = Decoration.line({ class: "cm-sf-current" });

/** Lines of the statement at the cursor get a tinted background. */
const currentStatement = EditorView.decorations.compute(
  ["doc", "selection", statements],
  (state) => {
    const statement = statementAt(state.field(statements), state.selection.main.head);
    if (!statement) return Decoration.none;
    const first = state.doc.lineAt(statement.from).number;
    const last = state.doc.lineAt(statement.to).number;
    const ranges = [];
    for (let n = first; n <= last; n += 1) ranges.push(currentLine.range(state.doc.line(n).from));
    return Decoration.set(ranges);
  },
);

class RunMarker extends GutterMarker {
  override toDOM() {
    const el = document.createElement("span");
    el.className = "cm-sf-run";
    el.title = "Run this statement";
    el.textContent = "\u25B6";
    return el;
  }
}
const runMarker = new RunMarker();

function runGutter(onRun: (target: RunTarget) => void): Extension {
  return gutter({
    class: "cm-sf-run-gutter",
    markers: (view) =>
      RangeSet.of(
        view.state
          .field(statements)
          .map((s) => runMarker.range(view.state.doc.lineAt(s.from).from)),
        true,
      ),
    initialSpacer: () => runMarker,
    domEventHandlers: {
      mousedown(view, line) {
        const statement = view.state
          .field(statements)
          .find((s) => view.state.doc.lineAt(s.from).from === line.from);
        if (!statement) return false;
        view.dispatch({ selection: { anchor: statement.from } });
        onRun({ sql: statement.text, offset: statement.from });
        return true;
      },
    },
  });
}

function targetOf(state: EditorState): RunTarget {
  const { from, to, head } = state.selection.main;
  if (from !== to) return { sql: state.sliceDoc(from, to), offset: from };
  const statement = statementAt(state.field(statements), head);
  return statement
    ? { sql: statement.text, offset: statement.from }
    : { sql: state.doc.toString(), offset: 0 };
}

/**
 * Styles of the label and help, which sit outside `.cm-editor` (constructed: CSP allows it). The
 * worksheet tab names the editor visually, so the label and help are visually hidden but read.
 */
const HOST_CSS = `
  :host { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .sf-editor { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
  .sf-editor > .cm-editor { flex: 1 1 auto; min-height: 0; }
  .sf-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
`;

const theme = EditorView.theme({
  "&": {
    height: "100%",
    background: "var(--color-background, Canvas)",
    color: "var(--color-ink, CanvasText)",
    fontSize: "0.8125rem",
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
    color: "var(--color-muted-foreground, GrayText)",
    borderRight: "1px solid var(--color-sf-divider, GrayText)",
  },
  ".cm-sf-current": {
    background: "color-mix(in srgb, var(--color-primary, Highlight) 7%, transparent)",
  },
  ".cm-sf-run-gutter .cm-gutterElement": { padding: "0 4px", cursor: "pointer" },
  ".cm-sf-run": { color: "var(--color-sf-teal-text, LinkText)", fontSize: "0.625rem" },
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
  root.adoptedStyleSheets = [...root.adoptedStyleSheets.filter((s) => s !== sheet), sheet];

  const label = document.createElement("span");
  label.id = "sf-sql-label";
  label.className = "sf-sr";
  label.textContent = options.label;
  const help = document.createElement("p");
  help.id = "sf-sql-help";
  help.className = "sf-sr";
  help.textContent = options.help;
  const parent = document.createElement("div");
  parent.className = "sf-editor";
  root.append(label, parent, help);

  const run = (view: EditorView) => {
    options.onRun(targetOf(view.state));
    return true;
  };

  const extensions: Extension[] = [
    lineNumbers(),
    statements,
    runGutter((target) => options.onRun(target)),
    currentStatement,
    history(),
    drawSelection(),
    bracketMatching(),
    closeBrackets(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    placeholder("SELECT …"),
    sql({ dialect: PostgreSQL, schema: options.schema, upperCaseKeywords: true }),
    autocompletion({ activateOnTyping: true, maxRenderedOptions: 8 }),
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
    EditorView.lineWrapping,
    EditorView.updateListener.of((update) => {
      if (update.docChanged) options.onChange(update.state.doc.toString());
    }),
  ];

  const view = new EditorView({
    parent,
    root,
    state: EditorState.create({ doc: options.doc, extensions }),
  });

  return {
    focus: () => view.focus(),
    mark: (offset) => view.dispatch({ effects: setMark.of(offset) }),
    insert: (text) => {
      view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true });
      view.focus();
    },
    runTarget: () => targetOf(view.state),
    setDoc: (doc) => {
      if (doc !== view.state.doc.toString()) view.setState(EditorState.create({ doc, extensions }));
    },
    destroy: () => {
      view.destroy();
      root.replaceChildren();
    },
  };
}
