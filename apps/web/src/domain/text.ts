/**
 * Text helpers shared with the Python schema engine's rules (contracts/validation-rules.md,
 * "Trimming"). Trimming removes only leading/trailing ASCII whitespace — space, \t, \n, \r — because
 * JavaScript `String.prototype.trim()` and Python `str.strip()` disagree on other characters
 * (U+FEFF, U+001C–U+001F, U+0085, …). `.trim()` is banned in src/domain by ESLint.
 */

const isAsciiSpace = (code: number) =>
  code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;

/** Removes leading and trailing space, tab, newline, and carriage return. Linear time. */
export function trimAscii(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isAsciiSpace(text.charCodeAt(start))) start++;
  while (end > start && isAsciiSpace(text.charCodeAt(end - 1))) end--;
  return text.slice(start, end);
}

/** True if the text is empty after ASCII trimming. */
export function isBlankAscii(text: string): boolean {
  return trimAscii(text) === "";
}
