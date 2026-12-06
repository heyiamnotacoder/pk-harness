import type { Tool } from "../tool/index.ts";
import { diagnoseModel } from "./lib/diagnose-model.ts";
import { fitModel } from "./lib/fit-model.ts";
import { importDataset } from "./lib/import-dataset.ts";
import { nca } from "./lib/nca.ts";
import { profileDataset } from "./lib/profile-dataset.ts";
import { profileFile } from "./lib/profile-file.ts";
import { report } from "./lib/report.ts";

/** Every Tool pk-harness ships, in the order they are listed to users. */
export const builtinTools: readonly Tool[] = [
  profileFile,
  importDataset,
  profileDataset,
  nca,
  fitModel,
  diagnoseModel,
  report,
];

export { DATASET_FILES, readDatasetOrigin } from "./lib/project-dataset.ts";
export type { ImportDatasetOutput, ImportDatasetPreview } from "./lib/import-dataset.ts";
export type { NcaOutput } from "./lib/nca.ts";
export type { FitModelOutput } from "./lib/fit-model.ts";
export type { DiagnoseModelOutput, DiagnosticSummary } from "./lib/diagnose-model.ts";
export type { DatasetProfile } from "./lib/profile-dataset.ts";
export type { FileProfile } from "./lib/profile-file.ts";
export type { ReportOutput } from "./lib/report.ts";
export { parseImportMapping } from "./lib/import-mapping.ts";
export type { ImportMapping } from "./lib/import-mapping.ts";
