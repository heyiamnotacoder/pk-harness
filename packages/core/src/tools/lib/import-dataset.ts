import { isAbsolute } from "node:path";
import { z } from "zod";
import {
  buildDataset,
  COLUMN_ACTIONS,
  DATASET_ORIGINS,
  DATE_ORDERS,
  DatasetError,
  deidentify,
  encodeDataset,
  fingerprintFile,
  IDENTIFIER_DECISIONS,
  readTable,
  STANDARD_COLUMNS,
  summarizeDataset,
  type Dataset,
  type Deidentification,
} from "../../dataset/index.ts";
import { defineTool } from "../../tool/index.ts";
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
    mapping: z
      .partialRecord(z.enum(STANDARD_COLUMNS), z.string().min(1))
      .optional()
      .describe(
        "Standard column → column of the file. Standard columns not listed are taken from a file column of the same name.",
      ),
    units: z
      .record(z.string(), z.string())
      .describe(
        "Unit of every value column, by Dataset column name: TIME, DV, AMT and each covariate.",
      ),
    identifiers: z
      .record(z.string(), z.enum(IDENTIFIER_DECISIONS))
      .optional()
      .describe(
        "The user's decision on each column flagged as a suspected Identifier, by file column: drop or keep. Drop also removes any other column.",
      ),
    dateOrder: z
      .enum(DATE_ORDERS)
      .optional()
      .describe(
        "Whether dates such as 02/03/2024 are day first (dmy) or month first (mdy), when the data cannot tell.",
      ),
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
  observations: z.number().int(),
  columns: z.array(z.object({ name: z.string(), unit: z.string().nullable() })),
});

const output = counts.extend({
  origin: z.enum(DATASET_ORIGINS),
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

/** Read the original file in place, de-identify it, and build the Dataset. Writes nothing. */
async function prepareImport(
  { file, origin, mapping, units, identifiers, dateOrder }: Input,
  sourceFingerprint: string,
): Promise<Prepared> {
  const deidentified = deidentify(await readTable(file), {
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
    "Import a Dataset into the Project from a CSV or TSV file, with a column mapping and a unit for every value column. De-identifies it first: drops name and free-text columns, replaces patient IDs with sequential numbers, turns calendar dates into time since first dose and date of birth into age, and refuses to run until every column that looks like an Identifier has a decision. Writes the Project's Dataset; the original file is fingerprinted, never copied.",
  version: "0.2.0",
  input,
  output,
  // It replaces the Project's Dataset, and the Origin it records decides the
  // lock to Strict mode (D30): the user confirms an import the Agent asks for.
  destructive: true,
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
    const prepared = await prepareImport(input, sourceFingerprint);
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
    return {
      output: {
        ...described,
        origin: input.origin,
        sourceFingerprint,
        deidentification: [...changes],
      },
      summary: `Imported ${String(described.subjects)} subjects, ${String(described.doses)} doses and ${String(described.observations)} observations (${input.origin})`,
      files: [
        { path: DATASET_FILES.table, content: encoded.csv },
        { path: DATASET_FILES.metadata, content: encoded.metadata },
      ],
      datasetFingerprint: sourceFingerprint,
    };
  },
  preview: {
    output: preview,
    async build(input) {
      const sourceFingerprint = await fingerprintFile(input.file);
      const blocked = {
        ready: false,
        sourceFingerprint,
        changes: [],
        suspected: [],
        problems: [],
        dataset: null,
      };
      let prepared: Prepared;
      try {
        prepared = await prepareImport(input, sourceFingerprint);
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
  },
  // The original file's path may hold an Identifier, so the Run records only its
  // fingerprint (D22, in the output and datasetFingerprint), never the path.
  // The decisions on suspected Identifiers are recorded with the rest (D36).
  recordedInput: ({ origin, mapping, units, identifiers, dateOrder, previewedFingerprint }) => ({
    origin,
    mapping,
    units,
    identifiers,
    dateOrder,
    previewedFingerprint,
  }),
  // Counts, column names, units and de-identification actions only: no row-level values.
  agentView: (result) => result,
});
