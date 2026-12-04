import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { CsvError, parse } from "csv-parse/sync";
import { DatasetError } from "./errors.ts";

/** A table as read from the user's file: header names and raw cell text. */
export interface Table {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/**
 * The reason a file could not be read, without its path or contents: the
 * path may name a patient, and the parser quotes the cells it chokes on.
 */
function unreadable(error: unknown): DatasetError | undefined {
  if (error instanceof CsvError) {
    const line = typeof error.lines === "number" ? `, line ${String(error.lines)}` : "";
    return new DatasetError([`The file is not a valid CSV or TSV table (${error.code}${line}).`]);
  }
  if (error instanceof Error && "code" in error && typeof error.code === "string") {
    return new DatasetError([`The file could not be read (${error.code}).`]);
  }
  return undefined;
}

/** Run a read of the user's file, turning its errors into ones that hold no Identifier. */
async function reading<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw unreadable(error) ?? error;
  }
}

/**
 * Read a CSV or TSV file in place. The delimiter comes from the extension
 * (.tsv or .tab for tabs), or from the header line for any other extension.
 */
export async function readTable(path: string): Promise<Table> {
  return reading(async () => parseTable(path, await readFile(path, "utf8")));
}

function parseTable(path: string, text: string): Table {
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
  return reading(async () => {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
    return `sha256:${hash.digest("hex")}`;
  });
}
