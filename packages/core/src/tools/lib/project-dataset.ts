import { decodeDataset, type Dataset } from "../../dataset/index.ts";
import { PROJECT_LAYOUT, type Project } from "../../project/index.ts";

/** Where a Project keeps its Dataset (milestone 1: one Dataset per Project). */
export const DATASET_FILES = {
  table: `${PROJECT_LAYOUT.dataset}/dataset.csv`,
  metadata: `${PROJECT_LAYOUT.dataset}/dataset.json`,
} as const;

/** Read the Project's Dataset, or explain how to import one. */
export async function readProjectDataset(project: Project): Promise<Dataset> {
  if (!(await project.exists(DATASET_FILES.metadata))) {
    throw new Error("This Project has no Dataset yet. Import one first with `pkh import`.");
  }
  return decodeDataset(
    await project.readText(DATASET_FILES.table),
    await project.readText(DATASET_FILES.metadata),
  );
}
