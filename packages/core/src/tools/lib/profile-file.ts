// The pre-import Profile (M2-11): the aggregate view of an original file that
// the Agent proposes a column mapping from (D35, ADR-0002). Built on the
// Dataset Profile's rules: TypeScript chooses what to describe after D36's
// Identifier detection, and R computes every statistic.
import { isAbsolute } from "node:path";
import { z } from "zod";
import {
  COLUMN_KINDS,
  describeColumns,
  fingerprintFile,
  readTable,
  STANDARD_COLUMNS,
  suggestMapping,
} from "../../dataset/index.ts";
import { defineTool } from "../../tool/index.ts";
import { statistics } from "./statistics.ts";

const input = z
  .object({
    file: z
      .string()
      .refine(isAbsolute, "Give the file as an absolute path.")
      .describe(
        "Absolute path to the original CSV or TSV file. It is read in place, never copied.",
      ),
  })
  .strict();

const column = z.object({
  name: z.string(),
  /** What the values look like (see COLUMN_KINDS). */
  kind: z.enum(COLUMN_KINDS),
  /** The unit written in the header, if any. */
  unit: z.string().nullable(),
  /** Cells left empty or written ".". */
  missing: z.number().int(),
  /** Cells of a number column written as below the limit of quantification (BLQ, <0.5, ...). */
  blq: z.number().int(),
  /** Why the column is treated as holding Identifiers (D36); such a column has no statistics. */
  identifier: z.string().nullable(),
  /** Over the numbers present, BLQ markers left out; null unless a number column that is not an Identifier. */
  statistics: statistics.nullable(),
});

const output = z.object({
  /** The original file's fingerprint (D22): an import of the same file records the same one. */
  sourceFingerprint: z.string(),
  rows: z.number().int(),
  columns: z.array(column),
  /** Standard columns the file seems to hold, from the column names alone, with the unit in each header. */
  suggestions: z.array(
    z.object({
      standard: z.enum(STANDARD_COLUMNS),
      column: z.string(),
      unit: z.string().nullable(),
    }),
  ),
});

/** A pre-import Profile: what the Agent may see of an original file before it is imported. */
export type FileProfile = z.output<typeof output>;

export const profileFile = defineTool({
  name: "profile-file",
  description:
    "Profile an original CSV or TSV file before importing it, to propose its column mapping: the number of rows and, per column, its name, kind (number, date, clock-time, text or empty), the unit written in its header, missing values, BLQ markers, and summary statistics (n, mean, SD, geometric mean, CV%, median, range) of number columns. Columns that may hold Identifiers (names, hospital numbers, dates, dates of birth, subject IDs, text) are named with the reason and never described further. Also suggests standard columns from the column names. Reads the file in place and writes nothing but its Run; never shows a value or row of the file.",
  version: "0.1.0",
  input,
  output,
  async execute({ file }, { r, signal }) {
    const sourceFingerprint = await fingerprintFile(file);
    const table = await readTable(file);
    const described = describeColumns(table);
    const toSummarise = described.flatMap((c) => (c.values === null ? [] : [c.values]));
    const raw =
      toSummarise.length === 0
        ? []
        : await r.call(
            "column_statistics",
            { columns: toSummarise },
            signal === undefined ? {} : { signal },
          );
    const summarised = z.array(statistics).parse(raw);
    if (summarised.length !== toSummarise.length) {
      throw new Error("The R engine returned statistics for the wrong number of columns.");
    }
    // R returns statistics in the order the columns with values were sent.
    let next = 0;
    const columns = described.map(({ values, ...rest }) => ({
      ...rest,
      statistics: values === null ? null : (summarised[next++] ?? null),
    }));
    const identifiers = columns.filter((c) => c.identifier !== null).length;
    return {
      output: {
        sourceFingerprint,
        rows: table.rows.length,
        columns,
        suggestions: suggestMapping(table.columns, {}),
      },
      summary: `Pre-import Profile of ${String(columns.length)} columns and ${String(table.rows.length)} rows; ${String(identifiers)} treated as Identifiers`,
      datasetFingerprint: sourceFingerprint,
    };
  },
  // The file's path may name a patient or a ward: the Run records its fingerprint only (D22).
  recordedInput: () => ({}),
  // Names, kinds, counts and statistics of non-Identifier columns only (ADR-0002).
  agentView: (profile) => profile,
});
