import { isAbsolute } from "node:path";
import { z } from "zod";
import {
  buildDataset,
  DATASET_ORIGINS,
  encodeDataset,
  fingerprintFile,
  readTable,
  STANDARD_COLUMNS,
  summarizeDataset,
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
    origin: z
      .enum(DATASET_ORIGINS)
      .refine((origin) => origin !== "patient-derived", {
        error:
          "Patient-derived Datasets cannot be imported yet, because de-identification is not built. Import public or simulated data.",
      })
      .describe("Where the records came from (D30)."),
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
  })
  .strict();

const output = z.object({
  subjects: z.number().int(),
  doses: z.number().int(),
  observations: z.number().int(),
  columns: z.array(z.object({ name: z.string(), unit: z.string().nullable() })),
  origin: z.enum(DATASET_ORIGINS),
  sourceFingerprint: z.string(),
});

/** The output of the import-dataset Tool. */
export type ImportDatasetOutput = z.output<typeof output>;

export const importDataset = defineTool({
  name: "import-dataset",
  description:
    "Import a Dataset into the Project from a CSV or TSV file in NONMEM-style layout, with a column mapping and a unit for every value column. Writes the Project's Dataset; the original file is fingerprinted, never copied.",
  version: "0.1.0",
  input,
  output,
  async execute({ file, origin, mapping, units }) {
    const sourceFingerprint = await fingerprintFile(file);
    const dataset = buildDataset(await readTable(file), {
      ...(mapping === undefined ? {} : { mapping }),
      units,
      origin,
      sourceFingerprint,
    });
    const encoded = encodeDataset(dataset);
    const counts = summarizeDataset(dataset);
    return {
      output: {
        ...counts,
        columns: dataset.columns.map((column) => ({
          name: column.name,
          unit: column.unit?.symbol ?? null,
        })),
        origin,
        sourceFingerprint,
      },
      summary: `Imported ${String(counts.subjects)} subjects, ${String(counts.doses)} doses and ${String(counts.observations)} observations (${origin})`,
      files: [
        { path: DATASET_FILES.table, content: encoded.csv },
        { path: DATASET_FILES.metadata, content: encoded.metadata },
      ],
      datasetFingerprint: sourceFingerprint,
    };
  },
  // The original file's path may hold an Identifier, so the Run records only its
  // fingerprint (D22, in the output and datasetFingerprint), never the path.
  recordedInput: ({ origin, mapping, units }) => ({ origin, mapping, units }),
  // Counts, column names and units only: no row-level values.
  agentView: (result) => result,
});
