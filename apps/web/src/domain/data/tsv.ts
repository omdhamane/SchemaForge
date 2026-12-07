/**
 * Tab-separated text from a spreadsheet (feature 010, US3; contracts/data-grid.md §4). Rows are
 * separated by line breaks (LF or CRLF), fields by tabs. A field that starts with a double quote
 * is quoted: it ends at the next lone `"`, may hold tabs and line breaks, and `""` inside it is one
 * quote (Excel's format). A trailing line break is ignored. An empty, unquoted field is NULL; a
 * quoted empty field (`""`) is the empty string.
 */
export function parseTsv(text: string): (string | null)[][] {
  const rows: (string | null)[][] = [];
  let row: (string | null)[] = [];
  let field = "";
  let quoted = false;
  let started = false; // anything seen in the current row

  const endField = () => {
    row.push(field === "" && !quoted ? null : field);
    field = "";
    quoted = false;
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
    started = false;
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
    if (ch === "\t") {
      started = true;
      endField();
      i++;
    } else if (ch === "\r" || ch === "\n") {
      endRow();
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
    } else {
      started = true;
      field += ch;
      i++;
    }
  }
  if (started || field !== "" || quoted) endRow();
  return rows;
}
