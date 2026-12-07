// The poppk module (validation arm 2, M3-7): Population PK estimates from
// fit-model compared with published reference results on public Datasets
// and with the true values of a simulated one, each within a recorded
// tolerance; the case file, the run through core's Tool runner, the results
// file and summary.md.
export {
  loadValidationCases,
  ValidationCasesError,
  type Quantity,
  type Reference,
  type Tolerance,
  type ValidationCase,
  type ValidationCases,
} from "./lib/cases.ts";
export {
  compareFit,
  MEASURES,
  quantityLabel,
  type Comparison,
  type FitResults,
  type Measure,
} from "./lib/compare.ts";
export {
  allWithin,
  caseWithin,
  POPPK_FORMAT,
  readPopPkResults,
  writePopPkResults,
  type CaseResult,
  type PopPkResults,
} from "./lib/results.ts";
export { runValidation, type Validated, type ValidationOptions } from "./lib/run.ts";
export { popPkMarkdown } from "./lib/summary.ts";
