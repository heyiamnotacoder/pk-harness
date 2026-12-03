import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { parse } from "csv-parse/sync";

/** A table as read from the user's file: header names and raw cell text. */
export interface Table {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/**
 * Read a CSV or TSV file in place. The delimiter comes from the extension
 * (.tsv or .tab for tabs), or from the header line for any other extension.
 */
export async function readTable(path: string): Promise<Table> {
  const text = await readFile(path, "utf8");
  const extension = extname(path).toLowerCase();
  const newline = text.indexOf("\n");
  const header = newline < 0 ? text : text.slice(0, newline);
  const tabbed =
    extension === ".tsv" ||
    extension === ".tab" ||
    (extension !== ".csv" && header.includes("\t") && !header.includes(","));
  const records: string[][] = parse(text, {
    bom: true,
    delimiter: tabbed ? "\t" : ",",
    skip_empty_lines: true,
    trim: true,
    relax_column_count: false,
  });
  const [columns = [], ...rows] = records;
  return { columns, rows };
}

/** SHA-256 fingerprint of a file's bytes, as "sha256:<hex>" (D22). */
export async function fingerprintFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return `sha256:${hash.digest("hex")}`;
}
