import {
  decodeDataset,
  decodeDatasetOrigin,
  fingerprintDataset,
  type Dataset,
  type DatasetOrigin,
} from "../../dataset/index.ts";
import { PROJECT_LAYOUT, type ProjectReader } from "../../project/index.ts";

/**
 * Where a Project keeps its Dataset (milestone 1: one Dataset per Project),
 * relative to the Project folder.
 */
export const DATASET_FILES = {
  table: `${PROJECT_LAYOUT.dataset}/dataset.csv`,
  metadata: `${PROJECT_LAYOUT.dataset}/dataset.json`,
  /** The import settings used, in the mapping-file format, to repeat the import. */
  mapping: `${PROJECT_LAYOUT.dataset}/mapping.json`,
} as const;

/** The Project's Dataset, with the fingerprint of its stored files. */
export interface ProjectDataset {
  readonly dataset: Dataset;
  readonly fingerprint: string;
}

/** Read the Project's Dataset, or explain how to import one. */
export async function readProjectDataset(project: ProjectReader): Promise<ProjectDataset> {
  if (!(await project.exists(DATASET_FILES.metadata))) {
    throw new Error("This Project has no Dataset yet. Import one first with `pkh import`.");
  }
  const encoded = {
    csv: await project.readText(DATASET_FILES.table),
    metadata: await project.readText(DATASET_FILES.metadata),
  };
  return {
    dataset: decodeDataset(encoded.csv, encoded.metadata),
    fingerprint: fingerprintDataset(encoded),
  };
}

/**
 * The Origin of the Project's Dataset (D30), or `null` while it has none. Reads
 * the Dataset's description only, never its rows.
 */
export async function readDatasetOrigin(project: ProjectReader): Promise<DatasetOrigin | null> {
  if (!(await project.exists(DATASET_FILES.metadata))) return null;
  return decodeDatasetOrigin(await project.readText(DATASET_FILES.metadata));
}
