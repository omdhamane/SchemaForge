/**
 * CSV files for the data grid (feature 011; FR-002, FR-003; spec US1). Read in the browser only.
 *
 * - Strict UTF-8 (invalid bytes are refused), an optional BOM is ignored, at most 1 MB.
 * - Delimiter `,` or `;`: detected from the header line (the more frequent outside quotes; comma on
 *   a tie) unless given.
 * - RFC 4180: a field in double quotes may hold the delimiter, line breaks and `""` (one quote).
 *   LF or CRLF line ends; a trailing line break is ignored.
 * - The first line is the header; at most 1,000 data rows. An empty field is NULL; a quoted empty
 *   field is the empty string (as when pasting, feature 010).
 */
import { trimAscii } from "../text";

export const MAX_CSV_BYTES = 1024 * 1024;
export const MAX_CSV_ROWS = 1000;

export type Delimiter = "," | ";";

export interface CsvTable {
  delimiter: Delimiter;
  header: string[];
  rows: (string | null)[][];
  /** Rows with more fields than the header (the extras are ignored). */
  longRows: number;
}

export type CsvResult = { ok: true; csv: CsvTable } | { ok: false; reason: string };

/** Decodes the file's bytes: strict UTF-8, BOM removed, size checked first. */
export function decodeCsv(
  bytes: Uint8Array,
): { ok: true; text: string } | { ok: false; reason: string } {
  if (bytes.byteLength > MAX_CSV_BYTES)
    return { ok: false, reason: "The file is larger than 1 MB." };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, reason: "The file isn't valid UTF-8 text." };
  }
  return { ok: true, text: text.startsWith("﻿") ? text.slice(1) : text };
}

/** The more frequent of `,` and `;` outside quotes in the first line; comma on a tie. */
export function detectDelimiter(text: string): Delimiter {
  let commas = 0;
  let semicolons = 0;
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) break;
    else if (!quoted && ch === ",") commas++;
    else if (!quoted && ch === ";") semicolons++;
  }
  return semicolons > commas ? ";" : ",";
}

/** Splits CSV text into records of fields (empty unquoted field = null). */
function records(text: string, delimiter: Delimiter): (string | null)[][] {
  const out: (string | null)[][] = [];
  let record: (string | null)[] = [];
  let field = "";
  let quoted = false;
  let started = false;
  const endField = () => {
    record.push(field === "" && !quoted ? null : field);
    field = "";
    quoted = false;
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '"' && field === "" && !quoted) {
      quoted = true;
      started = true;
      i++;
      while (i < text.length) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        field += text[i];
        i++;
      }
      continue;
    }
    if (ch === delimiter) {
      started = true;
      endField();
      i++;
    } else if (ch === "\r" || ch === "\n") {
      endField();
      out.push(record);
      record = [];
      started = false;
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
    } else {
      started = true;
      field += ch;
      i++;
    }
  }
  if (started || field !== "" || quoted) {
    endField();
    out.push(record);
  }
  return out;
}

/** Parses decoded CSV text with the header and limits of FR-002. */
export function parseCsv(text: string, delimiter: Delimiter = detectDelimiter(text)): CsvResult {
  const all = records(text, delimiter);
  const [headerRecord, ...data] = all;
  if (!headerRecord || headerRecord.every((h) => h === null || trimAscii(h) === "")) {
    return { ok: false, reason: "The file has no header line." };
  }
  if (data.length > MAX_CSV_ROWS) {
    return {
      ok: false,
      reason: `The file has ${data.length.toLocaleString("en-US")} rows; at most 1,000 can be imported.`,
    };
  }
  const header = headerRecord.map((h, i) => trimAscii(h ?? "") || `Column ${i + 1}`);
  let longRows = 0;
  const rows = data.map((record) => {
    if (record.length > header.length) longRows++;
    return Array.from({ length: header.length }, (_, i) => record[i] ?? null);
  });
  return { ok: true, csv: { delimiter, header, rows, longRows } };
}

/** A header or column name for matching: lowercase, without spaces, `-` and `_`. */
export const normalizeName = (name: string) => name.toLowerCase().replace(/[\s_-]+/g, "");

/** For each column name, the index of the first CSV header with the same normalized name, or null. */
export function matchHeaders(
  columnNames: readonly string[],
  header: readonly string[],
): (number | null)[] {
  const normalized = header.map(normalizeName);
  return columnNames.map((name) => {
    const index = normalized.indexOf(normalizeName(name));
    return index >= 0 ? index : null;
  });
}
