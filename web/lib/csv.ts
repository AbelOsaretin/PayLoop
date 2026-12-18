export type CsvCell = string | number | bigint | boolean | null | undefined;

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const UTF8_BOM = "\uFEFF";

/**
 * Escapes a single CSV cell:
 * - Converts nullish values to empty string
 * - Prefixes `'` to cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` to
 *   prevent spreadsheet formula injection
 * - Doubles internal double quotes and wraps the cell in double quotes
 */
export function escapeCsvCell(value: CsvCell): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = FORMULA_PREFIX_RE.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * Serializes a 2D array of cells to a UTF-8 BOM-prefixed CSV string.
 * The BOM ensures Excel renders Naira (₦) and other Unicode text correctly.
 */
export function toCsv(rows: ReadonlyArray<ReadonlyArray<CsvCell>>): string {
  const body = rows.map((row) => row.map(escapeCsvCell).join(",")).join("\n");
  return `${UTF8_BOM}${body}`;
}

/** Parses CSV records, including escaped quotes and newlines inside quoted cells. */
export function parseCsv(input: string): string[][] {
  const source = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let state: "plain" | "quoted" | "closed" = "plain";
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (state === "quoted") {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') {
        cell += char;
        i++;
      } else state = "closed";
    } else if (char === "," || char === "\n" || char === "\r") {
      row.push(cell);
      cell = "";
      state = "plain";
      if (char !== ",") {
        rows.push(row);
        row = [];
        if (char === "\r" && source[i + 1] === "\n") i++;
      }
    } else if (char === '"' && state === "plain" && !cell) {
      state = "quoted";
    } else if (char === '"' || state === "closed") {
      throw new Error(
        `Unexpected character after or inside a quote in CSV record ${rows.length + 1}.`,
      );
    } else {
      cell += char;
    }
  }
  if (state === "quoted")
    throw new Error(`Unclosed quote in CSV record ${rows.length + 1}.`);
  if (row.length || cell || state === "closed") rows.push([...row, cell]);
  return rows;
}
