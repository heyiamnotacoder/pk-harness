// The nca module (validation arm 1, V1-2): the nca Tool's per-subject results
// compared with Phoenix WinNonlin's and NonCompart's published results on
// public and simulated Datasets, equal or within a recorded relative
// tolerance; the case file, the run through core's Tool runner, the results
// file and summary.md.
export { loadNcaCases, NcaCasesError, type NcaCase, type NcaCases } from "./lib/cases.ts";
export {
  compareNca,
  dosesOf,
  NCA_PARAMETERS,
  parseTable,
  type NcaComparison,
  type NcaSubject,
  type NcaTolerance,
} from "./lib/compare.ts";
export {
  allNcaWithin,
  byParameter,
  NCA_FORMAT,
  ncaCaseWithin,
  readNcaResults,
  writeNcaResults,
  type NcaCaseResult,
  type NcaResults,
  type ParameterSummary,
} from "./lib/results.ts";
export { runNcaValidation, type NcaOptions, type NcaValidated } from "./lib/run.ts";
export { ncaMarkdown, relativeText, scientific } from "./lib/summary.ts";
