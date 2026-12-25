/**
 * The SQL Worksheet's editor (feature 018; FR-051, FR-054; spike S2). CodeMirror 6 mounted in an
 * open shadow root: style-mod then uses constructed style sheets (adoptedStyleSheets), which the
 * page's `style-src 'self'` doesn't govern, instead of a `<style>` element it would block. The
 * label and help live inside the shadow root too, since aria-labelledby can't cross its boundary.
 *
 * - SQL highlighting and completion of keywords, tables and columns (PostgreSQL dialect).
 * - Mod-Enter runs; Tab indents, and Escape then Tab leaves the editor (CodeMirror's escape hatch,
 *   run by `escape()` because the dialog has to stop Escape first).
 * - The completion list doesn't scroll (axe scrollable-region-focusable).
 * - `mark(position)` underlines where the gate or the database refused the query.
 *
 * Imported only when the worksheet opens, so the editor code isn't in the main bundle.
 */
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  completionKeymap,
  completionStatus,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { bracketMatching, defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState, Prec, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  drawSelection,
  EditorView,
  keymap,
  lineNumbers,
  placeholder,
  type DecorationSet,
} from "@codemirror/view";

export interface SqlEditorOptions {
  doc: string;
  /** Table name → column names, for completion. */
  schema: Record<string, string[]>;
  label: string;
  help: string;
  onChange(doc: string): void;
  onRun(): void;
}

export interface SqlEditor {
  focus(): void;
  /** Underlines the character at `offset` (UTF-16), or clears the mark with null. */
  mark(offset: number | null): void;
  /**
   * Escape from the host dialog, which must prevent the event to stay open (and CodeMirror skips
   * prevented events): closes the completion list, or else turns on tab-focus mode for 2 s, so
   * the next Tab leaves the editor (CodeMirror's escape hatch).
   */
  escape(): void;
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

/** Styles of the label and help, which sit outside `.cm-editor` (constructed: CSP allows it). */
const HOST_CSS = `
  :host { display: block; }
  .sf-label { display: block; font: 500 0.875rem/1.25rem var(--font-sans, system-ui); color: var(--color-ink, CanvasText); margin-bottom: 0.25rem; }
  .sf-help { font: 0.75rem/1rem var(--font-sans, system-ui); color: var(--color-muted-foreground, GrayText); margin: 0.25rem 0 0; }
`;

const theme = EditorView.theme({
  "&": {
    border: "1px solid var(--color-input, GrayText)",
    borderRadius: "0.375rem",
    background: "var(--color-background, Canvas)",
    color: "var(--color-ink, CanvasText)",
    fontSize: "0.8125rem",
  },
  "&.cm-focused": {
    outline: "2px solid var(--color-focus-ring, Highlight)",
    outlineOffset: "2px",
  },
  ".cm-content": {
    fontFamily: "var(--font-mono, ui-monospace, monospace)",
    minHeight: "8rem",
    caretColor: "var(--color-ink, CanvasText)",
  },
  ".cm-scroller": { maxHeight: "16rem", overflow: "auto" },
  ".cm-gutters": {
    background: "var(--color-muted, Canvas)",
    color: "var(--color-muted-foreground, GrayText)",
    border: "none",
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
  root.adoptedStyleSheets = [...root.adoptedStyleSheets.filter((s) => s !== sheet), sheet];

  const label = document.createElement("span");
  label.id = "sf-sql-label";
  label.className = "sf-label";
  label.textContent = options.label;
  const help = document.createElement("p");
  help.id = "sf-sql-help";
  help.className = "sf-help";
  help.textContent = options.help;
  const parent = document.createElement("div");
  root.append(label, parent, help);

  const run = () => {
    options.onRun();
    return true;
  };

  const view = new EditorView({
    parent,
    root,
    state: EditorState.create({
      doc: options.doc,
      extensions: [
        lineNumbers(),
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
      ],
    }),
  });

  return {
    focus: () => view.focus(),
    mark: (offset) => view.dispatch({ effects: setMark.of(offset) }),
    escape: () => {
      if (completionStatus(view.state) !== null) closeCompletion(view);
      else view.setTabFocusMode(2000);
    },
    destroy: () => {
      view.destroy();
      root.replaceChildren();
    },
  };
}
