import type { Tool } from "../tool/index.ts";
import { compareModels } from "./lib/compare-models.ts";
import { covariateSearch } from "./lib/covariate-search.ts";
import { diagnoseModel } from "./lib/diagnose-model.ts";
import { fitCustomModel } from "./lib/fit-custom-model.ts";
import { fitModel } from "./lib/fit-model.ts";
import { fitModels } from "./lib/fit-models.ts";
import { importDataset } from "./lib/import-dataset.ts";
import { nca } from "./lib/nca.ts";
import { profileDataset } from "./lib/profile-dataset.ts";
import { profileFile } from "./lib/profile-file.ts";
import { individualizeDose } from "./lib/individualize-dose.ts";
import { publishedModels } from "./lib/published-models.ts";
import { report } from "./lib/report.ts";
import { selectModel } from "./lib/select-model.ts";
import { simulateRegimen } from "./lib/simulate-regimen.ts";

/** Every Tool pk-harness ships, in the order they are listed to users. */
export const builtinTools: readonly Tool[] = [
  profileFile,
  importDataset,
  profileDataset,
  nca,
  fitModel,
  diagnoseModel,
  fitCustomModel,
  fitModels,
  covariateSearch,
  compareModels,
  selectModel,
  simulateRegimen,
  publishedModels,
  individualizeDose,
  report,
];

export { DATASET_FILES, readDatasetOrigin } from "./lib/project-dataset.ts";
export type { ImportDatasetOutput, ImportDatasetPreview } from "./lib/import-dataset.ts";
export type { NcaOutput } from "./lib/nca.ts";
export type { FitModelOutput } from "./lib/fit-model.ts";
export type { FitCustomModelOutput } from "./lib/fit-custom-model.ts";
export type { FitModelsOutput } from "./lib/fit-models.ts";
export type { CompareModelsOutput } from "./lib/compare-models.ts";
export type { CovariateSearchOutput, CovariateSearchPreview } from "./lib/covariate-search.ts";
export type { DiagnoseModelOutput, DiagnosticSummary } from "./lib/diagnose-model.ts";
export type { SelectModelOutput } from "./lib/select-model.ts";
export type { SimulateRegimenOutput } from "./lib/simulate-regimen.ts";
export type { PublishedModelsOutput } from "./lib/published-models.ts";
export type { IndividualizeDoseOutput } from "./lib/individualize-dose.ts";
export { readModelHistory } from "./lib/models.ts";
export type { DatasetProfile } from "./lib/profile-dataset.ts";
export type { FileProfile } from "./lib/profile-file.ts";
export type { ReportOutput } from "./lib/report.ts";
export { parseImportMapping } from "./lib/import-mapping.ts";
export type { ImportMapping } from "./lib/import-mapping.ts";
