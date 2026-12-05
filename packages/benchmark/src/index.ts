// @pkh/benchmark: the Agent reliability benchmark (validation arm 3, D15, D20)
// and the NCA response-time benchmark (issue #12, D25). Not published; run
// from the repository with `pnpm benchmark:agent` and `pnpm benchmark:response-time`.
export { benchmarkCli, responseTimeCli, type BenchmarkIo } from "./commands/index.ts";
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
export {
  measureResponseTimes,
  readResponseTimes,
  responseTimeMarkdown,
  type ResponseTimeResults,
} from "./response-time/index.ts";
