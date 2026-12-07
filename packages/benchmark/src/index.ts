// @pkh/benchmark: the Agent reliability benchmark (validation arm 3, D15, D20),
// the NCA response-time benchmark (issue #12, D25) and the Population PK
// validation (validation arm 2, M3-7). Not published; run from the repository
// with `pnpm benchmark:agent`, `pnpm benchmark:response-time` and `pnpm benchmark:poppk`.
export { benchmarkCli, popPkCli, responseTimeCli, type BenchmarkIo } from "./commands/index.ts";
export {
  readResults,
  summarize,
  summaryMarkdown,
  type BenchmarkResults,
  type Repetition,
  type Summary,
} from "./results/index.ts";
export { runBenchmark, runRepetition, type Limits } from "./repetitions/index.ts";
export { scriptedExpert } from "./scripted/index.ts";
export { loadTaskSet, TaskSetError, type Task, type TaskSet } from "./tasks/index.ts";
export { readResponseTimes, type ResponseTimeResults } from "./response-time/index.ts";
export {
  loadValidationCases,
  quantityLabel,
  readPopPkResults,
  ValidationCasesError,
  type PopPkResults,
  type ValidationCases,
} from "./poppk/index.ts";
