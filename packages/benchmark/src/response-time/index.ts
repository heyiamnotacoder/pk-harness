// The response-time module (issue #12, D25): cold, background and warm NCA timings through
// core's Tool runner, the results file that records them with the machine and
// versions, and the summary that judges them against the spec's target.
export { BENCHMARK_DATASETS, type BenchmarkDataset } from "./lib/datasets.ts";
export {
  measureResponseTimes,
  type MeasureOptions,
  type Measured,
  type RunnerKind,
} from "./lib/measure.ts";
export {
  readResponseTimes,
  RESPONSE_TIME_FORMAT,
  TARGET_SECONDS,
  writeResponseTimes,
  type Measurement,
  type ResponseTimeResults,
} from "./lib/results.ts";
export { responseTimeMarkdown, responseTimeRows, type ResponseTimeRow } from "./lib/summary.ts";
