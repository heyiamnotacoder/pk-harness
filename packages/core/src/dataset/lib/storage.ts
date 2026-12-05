import { createHash } from "node:crypto";
import { z } from "zod";
import { parseUnit } from "../../units/index.ts";
import { DATASET_ORIGINS, DOSE_ROUTES, type Dataset, type DatasetOrigin } from "./dataset.ts";

const MISSING = ".";

const metadataSchema = z.object({
  format: z.literal(1),
  origin: z.enum(DATASET_ORIGINS),
  /** Absent in Datasets imported before routes were recorded. */
  route: z.enum(DOSE_ROUTES).nullable().default(null),
  sourceFingerprint: z.string(),
  columns: z.array(z.object({ name: z.string(), unit: z.string().nullable() })),
});

/** A Dataset as stored in a Project: the table as CSV and its description as JSON. */
export interface EncodedDataset {
  readonly csv: string;
  readonly metadata: string;
}

/** Encode a Dataset for storage. Missing values are written as "." (the NONMEM convention). */
export function encodeDataset(dataset: Dataset): EncodedDataset {
  const names = dataset.columns.map((column) => column.name);
  const rowCount = dataset.values[names[0] ?? ""]?.length ?? 0;
  const lines = [names.join(",")];
  for (let row = 0; row < rowCount; row++) {
    lines.push(
      names
        .map((name) => {
          const value = dataset.values[name]?.[row] ?? null;
          return value === null ? MISSING : String(value);
        })
        .join(","),
    );
  }
  const metadata: z.input<typeof metadataSchema> = {
    format: 1,
    origin: dataset.origin,
    route: dataset.route,
    sourceFingerprint: dataset.sourceFingerprint,
    columns: dataset.columns.map((column) => ({
      name: column.name,
      unit: column.unit?.symbol ?? null,
    })),
  };
  return { csv: `${lines.join("\n")}\n`, metadata: `${JSON.stringify(metadata, null, 2)}\n` };
}

/** Decode a Dataset stored with encodeDataset. */
export function decodeDataset(csv: string, metadata: string): Dataset {
  const meta = metadataSchema.parse(JSON.parse(metadata));
  const [header = "", ...lines] = csv.split("\n").filter((line) => line !== "");
  const names = header.split(",");
  const expected = meta.columns.map((column) => column.name);
  if (names.join(",") !== expected.join(",")) {
    throw new Error(
      `The stored Dataset's columns (${names.join(", ")}) do not match its metadata.`,
    );
  }
  const cells = lines.map((line) => line.split(","));
  return {
    columns: meta.columns.map((column) => ({
      name: column.name,
      unit: column.unit === null ? null : parseUnit(column.unit),
    })),
    values: Object.fromEntries(
      names.map((name, index) => [
        name,
        cells.map((row, rowIndex) => {
          const cell = row[index] ?? MISSING;
          if (cell === MISSING) return null;
          const value = Number(cell);
          if (!Number.isFinite(value)) {
            throw new Error(
              `The stored Dataset is damaged: row ${String(rowIndex + 1)}, column ${name} holds "${cell}".`,
            );
          }
          return value;
        }),
      ]),
    ),
    origin: meta.origin,
    route: meta.route,
    sourceFingerprint: meta.sourceFingerprint,
  };
}

/** The Origin of a stored Dataset, from its description alone. */
export function decodeDatasetOrigin(metadata: string): DatasetOrigin {
  return metadataSchema.parse(JSON.parse(metadata)).origin;
}

/**
 * Fingerprint of a stored Dataset: SHA-256 over its table and description, so
 * two imports of one file with different mappings or units differ.
 */
export function fingerprintDataset(encoded: EncodedDataset): string {
  const hash = createHash("sha256").update(encoded.csv).update("\0").update(encoded.metadata);
  return `sha256:${hash.digest("hex")}`;
}
