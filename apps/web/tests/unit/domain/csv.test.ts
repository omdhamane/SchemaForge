/** T001 (feature 011; FR-002, FR-003): CSV decoding, parsing and header matching. */
import { describe, expect, it } from "vitest";
import {
  decodeCsv,
  detectDelimiter,
  matchHeaders,
  MAX_CSV_BYTES,
  parseCsv,
} from "@/domain/data/csv";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("decodeCsv", () => {
  it("removes a BOM and refuses invalid UTF-8 and files over 1 MB", () => {
    expect(decodeCsv(bytes("﻿a,b"))).toEqual({ ok: true, text: "a,b" });
    expect(decodeCsv(new Uint8Array([0x61, 0xff]))).toMatchObject({ ok: false });
    expect(decodeCsv(new Uint8Array(MAX_CSV_BYTES + 1))).toEqual({
      ok: false,
      reason: "The file is larger than 1 MB.",
    });
  });
});

describe("parseCsv", () => {
  it("detects ; from the header and reads quoted fields, CRLF and empty fields", () => {
    const text = 'ID;Name;Note\r\n1;"Smith; John";"say ""hi"""\r\n2;;"line\nbreak"\r\n3;"";\r\n';
    expect(detectDelimiter(text)).toBe(";");
    const result = parseCsv(text);
    expect(result).toEqual({
      ok: true,
      csv: {
        delimiter: ";",
        header: ["ID", "Name", "Note"],
        rows: [
          ["1", "Smith; John", 'say "hi"'],
          ["2", null, "line\nbreak"],
          ["3", "", null],
        ],
        longRows: 0,
      },
    });
  });

  it("uses commas on a tie, pads short rows with NULL and counts long rows", () => {
    expect(detectDelimiter("a;b,c")).toBe(",");
    expect(parseCsv("a,b\n1\n1,2,3")).toEqual({
      ok: true,
      csv: {
        delimiter: ",",
        header: ["a", "b"],
        rows: [
          ["1", null],
          ["1", "2"],
        ],
        longRows: 1,
      },
    });
  });

  it("refuses a file without a header or with more than 1,000 rows", () => {
    expect(parseCsv("")).toEqual({ ok: false, reason: "The file has no header line." });
    expect(parseCsv(`a\n${"1\n".repeat(1001)}`)).toMatchObject({ ok: false });
    expect(parseCsv(`a\n${"1\n".repeat(1000)}`)).toMatchObject({ ok: true });
  });
});

describe("matchHeaders", () => {
  it("matches names ignoring case, spaces, - and _; the first duplicate wins", () => {
    expect(
      matchHeaders(["id", "email", "full_name", "age"], ["ID", "e-mail", "Full Name", "id"]),
    ).toEqual([0, 1, 2, null]);
  });
});
