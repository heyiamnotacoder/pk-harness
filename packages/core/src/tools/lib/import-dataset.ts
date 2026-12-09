import { isAbsolute } from "node:path";
import { z } from "zod";
import {
  buildDataset,
  COLUMN_ACTIONS,
  DATASET_ORIGINS,
  DatasetError,
  deidentify,
  DOSE_ROUTES,
  encodeDataset,
  fingerprintFile,
  readTable,
  STANDARD_COLUMNS,
  suggestMapping,
  summarizeDataset,
  type Dataset,
  type Deidentification,
  type Table,
} from "../../dataset/index.ts";
import { defineTool } from "../../tool/index.ts";
import { encodeImportMapping, importSettings, settingsOf } from "./import-mapping.ts";
import { DATASET_FILES } from "./project-dataset.ts";

const input = z
  .object({
    file: z
      .string()
      .refine(isAbsolute, "Give the file as an absolute path.")
      .describe(
        "Absolute path to the original CSV or TSV file. It is read in place and never copied into the Project.",
      ),
    origin: z.enum(DATASET_ORIGINS).describe("Where the records came from (D30)."),
    ...importSettings,
    previewedFingerprint: z
      .string()
      .optional()
      .describe(
        "The sourceFingerprint of the preview the user confirmed. The import fails if the file has changed since.",
      ),
  })
  .strict();

type Input = z.output<typeof input>;

const columnChange = z.object({
  column: z.string(),
  action: z.enum(COLUMN_ACTIONS),
  detail: z.string(),
});
const counts = z.object({
  subjects: z.number().int(),
  doses: z.number().int(),
  /** Observation records, including those below the limit of quantification. */
  observations: z.number().int(),
  /** Observation records below the lower limit of quantification. */
  blq: z.number().int(),
  columns: z.array(z.object({ name: z.string(), unit: z.string().nullable() })),
});

const output = counts.extend({
  origin: z.enum(DATASET_ORIGINS),
  /** How the doses were given, if stated at import. */
  route: z.enum(DOSE_ROUTES).nullable(),
  sourceFingerprint: z.string(),
  /** What de-identification did to each column it changed (D36). */
  deidentification: z.array(columnChange),
});

/** The output of the import-dataset Tool. */
export type ImportDatasetOutput = z.output<typeof output>;

/**
 * What import-dataset would do, shown before anything is written (D36).
 * Column names, actions, reasons and counts only: never a value from the file.
 */
const preview = z.object({
  /** True when the import would succeed as it stands. */
  ready: z.boolean(),
  sourceFingerprint: z.string(),
  /** The file's column names. */
  columns: z.array(z.string()),
  /**
   * Standard columns the file seems to hold under another name, for the user
   * to confirm or correct. Never applied unless the user maps them.
   */
  suggestions: z.array(
    z.object({
      standard: z.enum(STANDARD_COLUMNS),
      column: z.string(),
      /** The unit written in the column's header, if any. */
      unit: z.string().nullable(),
    }),
  ),
  changes: z.array(columnChange),
  /** Columns that look like Identifiers and still need a decision. */
  suspected: z.array(z.object({ column: z.string(), reason: z.string() })),
  /** What must be fixed before importing. */
  problems: z.array(z.string()),
  /** The Dataset that would be written, once nothing blocks it. */
  dataset: counts.nullable(),
});

/** The preview of the import-dataset Tool. */
export type ImportDatasetPreview = z.output<typeof preview>;

/** The import as the Tool sees it: the de-identified Dataset, or what blocks it. */
type Prepared =
  | Extract<Deidentification, { status: "blocked" }>
  | {
      readonly status: "ready";
      readonly changes: Deidentification["changes"];
      readonly dataset: Dataset;
    };

/** De-identify the original file's table and build the Dataset. Writes nothing. */
function prepareImport(
  table: Table,
  { origin, mapping, units, identifiers, dateOrder, dose, route, blq }: Input,
  sourceFingerprint: string,
): Prepared {
  const deidentified = deidentify(table, {
    ...(mapping === undefined ? {} : { mapping }),
    units,
    ...(identifiers === undefined ? {} : { decisions: identifiers }),
    ...(dateOrder === undefined ? {} : { dateOrder }),
  });
  if (deidentified.status === "blocked") return deidentified;
  const dataset = buildDataset(deidentified.table, {
    ...(mapping === undefined ? {} : { mapping }),
    units: deidentified.units,
    origin,
    sourceFingerprint,
    ...(dose === undefined ? {} : { dose }),
    ...(route === undefined ? {} : { route }),
    ...(blq === undefined ? {} : { blq }),
  });
  return { status: "ready", changes: deidentified.changes, dataset };
}

/** Counts and columns of a Dataset, as the output and the preview show them. */
function describe(dataset: Dataset): z.output<typeof counts> {
  return {
    ...summarizeDataset(dataset),
    columns: dataset.columns.map((column) => ({
      name: column.name,
      unit: column.unit?.symbol ?? null,
    })),
  };
}

export const importDataset = defineTool<Input, ImportDatasetOutput, ImportDatasetPreview>({
  name: "import-dataset",
  description:
    "Import a Dataset into the Project from a CSV or TSV file, with a column mapping and a unit for every value column. De-identifies it first: drops name and free-text columns, replaces patient IDs with sequential numbers, turns calendar dates into time since first dose and date of birth into age, and refuses to run until every column that looks like an Identifier has a decision. Checks consistency (a subject and time on every record, times not decreasing within a subject, a dose for every subject, numbers where numbers belong). Recognises values below the limit of quantification from markers in the concentration column or a BLQ flag column. Completes a time–concentration table without dose records from a dose amount and time. Its preview suggests a column mapping from the column names, for the user to confirm. Writes the Project's Dataset and the mapping used; the original file is fingerprinted, never copied.",
  version: "0.5.0",
  input,
  output,
  // It replaces the Project's Dataset, and the Origin it records decides the
  // lock to Strict mode (D30): the user confirms an import the Agent asks for.
  confirmation: "destructive",
  async execute(input) {
    const sourceFingerprint = await fingerprintFile(input.file);
    if (
      input.previewedFingerprint !== undefined &&
      input.previewedFingerprint !== sourceFingerprint
    ) {
      throw new DatasetError([
        "The file has changed since its preview. Preview it again before importing.",
      ]);
    }
    const prepared = prepareImport(await readTable(input.file), input, sourceFingerprint);
    if (prepared.status === "blocked") {
      throw new DatasetError(
        prepared.suspected.map(
          ({ column, reason }) =>
            `Column ${column} looks like an Identifier (${reason}): decide to drop or keep it.`,
        ),
      );
    }
    const { dataset, changes } = prepared;
    const encoded = encodeDataset(dataset);
    const described = describe(dataset);
    const { subjects, doses, observations, blq } = described;
    const belowLloq = blq > 0 ? `, ${String(blq)} below the LLOQ` : "";
    return {
      output: {
        ...described,
        origin: input.origin,
        route: dataset.route,
        sourceFingerprint,
        deidentification: [...changes],
      },
      summary: `Imported ${String(subjects)} subjects, ${String(doses)} doses and ${String(observations)} observations${belowLloq} (${input.origin})`,
      files: [
        { path: DATASET_FILES.table, content: encoded.csv },
        { path: DATASET_FILES.metadata, content: encoded.metadata },
        { path: DATASET_FILES.mapping, content: encodeImportMapping(settingsOf(input)) },
      ],
      datasetFingerprint: sourceFingerprint,
    };
  },
  preview: {
    output: preview,
    async build(input) {
      const sourceFingerprint = await fingerprintFile(input.file);
      const table = await readTable(input.file);
      const blocked = {
        ready: false,
        sourceFingerprint,
        columns: [...table.columns],
        // Columns the user chose to drop are not suggested.
        suggestions: suggestMapping(
          table.columns.filter((column) => input.identifiers?.[column] !== "drop"),
          input.mapping ?? {},
        ),
        changes: [],
        suspected: [],
        problems: [],
        dataset: null,
      };
      let prepared: Prepared;
      try {
        prepared = prepareImport(table, input, sourceFingerprint);
      } catch (error) {
        if (!(error instanceof DatasetError)) throw error;
        return { ...blocked, problems: [...error.problems] };
      }
      if (prepared.status === "blocked") {
        return { ...blocked, changes: [...prepared.changes], suspected: [...prepared.suspected] };
      }
      return {
        ...blocked,
        ready: true,
        changes: [...prepared.changes],
        dataset: describe(prepared.dataset),
      };
    },
    // An import waits for the user's decision on every suspected Identifier,
    // and for its problems to be fixed: neither is the user's to confirm away.
    blockers: (preview) => [
      ...preview.suspected.map(
        ({ column, reason }) =>
          `Column ${column} looks like an Identifier (${reason}): ask the user whether to drop or keep it, and pass their decision in identifiers.`,
      ),
      ...preview.problems,
    ],
  },
  // The original file's path may hold an Identifier, so the Run records only its
  // fingerprint (D22, in the output and datasetFingerprint), never the path.
  // The decisions on suspected Identifiers are recorded with the rest (D36).
  recordedInput: (input) => ({
    origin: input.origin,
    ...settingsOf(input),
    previewedFingerprint: input.previewedFingerprint,
  }),
  // Counts, column names, units and de-identification actions only: no row-level values.
  agentView: (result) => result,
});
