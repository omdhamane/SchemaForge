/**
 * Keyboard shortcuts (T030, FR-090, FR-092, FR-093).
 *
 * Shortcut strings: modifiers joined with "+", then the key — "Mod+Shift+S", "T", "Shift+L",
 * "Alt+ArrowUp", "F2", "Delete", "?", "+", "Mod++". `Mod` is Ctrl on Windows/Linux and ⌘ on macOS.
 *
 * Dispatch rules (contracts/ui-commands.md):
 * 1. Character shortcuts (a printable key without Ctrl/⌘/Alt, e.g. "T", "Shift+L", "?") fire only
 *    while the canvas has focus and only if `singleKeyShortcuts` is on (WCAG 2.1.4).
 * 2. While typing in a field, only Ctrl/⌘ shortcuts, F-keys, and Alt + a non-character key (e.g.
 *    Alt+↑) fire, so typing, Delete and plain arrow keys keep their text-editing meaning.
 * 3. `canvas`-scoped commands fire only while the canvas has focus.
 */
import type { CommandRegistry } from "./commands";
import type { SettingsStore } from "./settings";

export interface ParsedShortcut {
  /** Lower-case `KeyboardEvent.key` value, e.g. "s", "arrowup", "f2", "?". */
  key: string;
  mod: boolean;
  shift: boolean;
  alt: boolean;
}

export function parseShortcut(shortcut: string): ParsedShortcut {
  let rest = shortcut;
  let key: string;
  if (rest === "+") {
    key = "+";
    rest = "";
  } else if (rest.endsWith("++")) {
    key = "+";
    rest = rest.slice(0, -2);
  } else {
    const parts = rest.split("+");
    key = parts.pop() ?? "";
    rest = parts.join("+");
  }
  const modifiers = new Set(rest ? rest.split("+").map((m) => m.toLowerCase()) : []);
  return {
    key: key.toLowerCase(),
    mod: modifiers.has("mod"),
    shift: modifiers.has("shift"),
    alt: modifiers.has("alt"),
  };
}

const isPrintable = (key: string) => [...key].length === 1;
const isLetter = (key: string) => /^[a-z]$/.test(key);
const isDigit = (key: string) => /^[0-9]$/.test(key);

/** True for shortcuts that use only a character key (WCAG 2.1.4 applies). */
export function isCharacterShortcut(shortcut: ParsedShortcut): boolean {
  return !shortcut.mod && !shortcut.alt && isPrintable(shortcut.key);
}

export function matchesShortcut(event: KeyboardEvent, shortcut: ParsedShortcut): boolean {
  const mod = event.ctrlKey || event.metaKey;
  if (mod !== shortcut.mod || event.altKey !== shortcut.alt) return false;

  // Shift+digit: match the physical key, because the produced character depends on the layout.
  if (isDigit(shortcut.key) && shortcut.shift) {
    return event.shiftKey && event.code === `Digit${shortcut.key}`;
  }

  const key = event.key.toLowerCase();
  if (key !== shortcut.key) return false;

  // Symbols such as "?" or "+" may need Shift to type; don't require or forbid it for them.
  const symbol = isPrintable(shortcut.key) && !isLetter(shortcut.key) && !isDigit(shortcut.key);
  return symbol && !shortcut.shift ? true : event.shiftKey === shortcut.shift;
}

const KEY_LABELS: Record<string, string> = {
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  delete: "Delete",
  backspace: "Backspace",
  enter: "Enter",
  escape: "Esc",
  home: "Home",
  end: "End",
};

/** Human-readable shortcut for tooltips and the shortcuts dialog (FR-092). */
export function formatShortcut(shortcut: string, platform: "mac" | "other"): string {
  const parsed = parseShortcut(shortcut);
  const keyLabel =
    KEY_LABELS[parsed.key] ??
    (/^f\d+$/.test(parsed.key)
      ? parsed.key.toUpperCase()
      : parsed.key.length === 1
        ? parsed.key.toUpperCase()
        : parsed.key);
  if (platform === "mac") {
    return `${parsed.mod ? "⌘" : ""}${parsed.alt ? "⌥" : ""}${parsed.shift ? "⇧" : ""}${keyLabel}`;
  }
  return [parsed.mod && "Ctrl", parsed.alt && "Alt", parsed.shift && "Shift", keyLabel]
    .filter(Boolean)
    .join("+");
}

/** ARIA names for keys that cannot be written literally in `aria-keyshortcuts`. */
const ARIA_KEYS: Record<string, string> = { "+": "Plus", " ": "Space" };

/**
 * `aria-keyshortcuts` value for a command's shortcuts (FR-092), e.g. ["Mod+S"] → "Control+S" (or
 * "Meta+S" on macOS); several shortcuts are space-separated. Undefined when there are none.
 */
export function ariaKeyShortcuts(
  shortcuts: readonly string[],
  platform: "mac" | "other",
): string | undefined {
  if (shortcuts.length === 0) return undefined;
  return shortcuts
    .map((shortcut) => {
      const { mod, alt, shift } = parseShortcut(shortcut);
      const raw = shortcut === "+" || shortcut.endsWith("++") ? "+" : shortcut.split("+").pop()!;
      const key = ARIA_KEYS[raw] ?? (raw.length === 1 ? raw.toUpperCase() : raw);
      return [mod && (platform === "mac" ? "Meta" : "Control"), alt && "Alt", shift && "Shift", key]
        .filter(Boolean)
        .join("+");
    })
    .join(" ");
}

export function detectPlatform(): "mac" | "other" {
  return typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform)
    ? "mac"
    : "other";
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    // Also inside an editable region (and where isContentEditable isn't implemented, e.g. jsdom).
    target.closest('[contenteditable]:not([contenteditable="false"])') !== null ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

function isInCanvas(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-region="canvas"]') !== null;
}

export interface ShortcutDispatcherOptions {
  registry: CommandRegistry;
  settings: SettingsStore;
}

export interface ShortcutDispatcher {
  /** Runs the matching command, if any. Returns true (and prevents the default) if one ran. */
  handleKeyDown(event: KeyboardEvent): boolean;
}

export function createShortcutDispatcher({
  registry,
  settings,
}: ShortcutDispatcherOptions): ShortcutDispatcher {
  return {
    handleKeyDown(event) {
      const editable = isEditable(event.target);
      const inCanvas = isInCanvas(event.target);

      for (const command of registry.list()) {
        for (const shortcut of command.shortcuts) {
          const parsed = parseShortcut(shortcut);
          if (!matchesShortcut(event, parsed)) continue;
          const fKey = /^f\d+$/.test(parsed.key);
          const altNonCharacter = parsed.alt && !isPrintable(parsed.key);
          if (editable && !parsed.mod && !fKey && !altNonCharacter) continue;
          // Undo/redo in a field: the field's own text undo (feature 006, FR-014).
          if (editable && command.yieldToTextEntry) continue;
          if (
            isCharacterShortcut(parsed) &&
            (!inCanvas || !settings.getState().singleKeyShortcuts)
          ) {
            continue;
          }
          if (command.scope === "canvas" && !inCanvas) continue;
          if (command.isEnabled?.() === false) continue;

          event.preventDefault();
          command.run({ shortcut });
          return true;
        }
      }
      return false;
    },
  };
}
