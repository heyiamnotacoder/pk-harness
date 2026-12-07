// The repetitions module: drives the harness's session API headless for each task,
// with a scripted approver, and records and scores what each repetition did.
export { runBenchmark, type BenchmarkOptions, type BenchmarkOutcome } from "./lib/benchmark.ts";
export {
  runRepetition,
  type Limits,
  type RepetitionOptions,
  type RepetitionOutcome,
} from "./lib/repetition.ts";
export { readFinalModel, type FinalEstimate, type FinalModel } from "./lib/final-model.ts";
export { checkModel } from "./lib/score.ts";
