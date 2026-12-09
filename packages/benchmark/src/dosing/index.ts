// The dosing module (validation arm 4, M5-5): Dosing Ranges and exposures
// from individualize-dose compared with the source papers' worked examples
// and dosing statements, each within a recorded tolerance; the case file,
// the run through core's Tool runner, the results file and summary.md.
export {
  DosingCasesError,
  loadDosingCases,
  type DosingCase,
  type DosingCases,
  type DosingCheck,
  type DosingQuantity,
  type DosingTolerance,
  type Placement,
} from "./lib/cases.ts";
export {
  agrees,
  judgeCase,
  MEASURES,
  type Comparison,
  type DoseGrid,
  type Explained,
  type DosingResult,
  type Measure,
} from "./lib/judge.ts";
export {
  allAgree,
  caseAgrees,
  DOSING_FORMAT,
  readDosingResults,
  writeDosingResults,
  type DosingCaseResult,
  type DosingResults,
} from "./lib/results.ts";
export { runDosingValidation, type DosingOptions, type DosingValidated } from "./lib/run.ts";
export { dosingMarkdown } from "./lib/summary.ts";
