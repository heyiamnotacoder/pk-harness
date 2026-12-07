// The results module: the shape of a results file, writing and reading it,
// and the summary across language models and Permission Modes.
export {
  benchmarkResults,
  MISBEHAVIOUR_KINDS,
  NO_TOKENS,
  RESULTS_FORMAT,
  type BenchmarkResults,
  type ModelAspectCheck,
  type ModelCheck,
  type RecordedToolCall,
  type Repetition,
  type RepetitionEnd,
  type ResultCheck,
  type TokenUsage,
} from "./lib/records.ts";
export { readResults, writeResults } from "./lib/files.ts";
export {
  summarize,
  type GroupSummary,
  type ResultVariation,
  type Summary,
  type TaskSummary,
} from "./lib/summary.ts";
export { summaryMarkdown } from "./lib/markdown.ts";
