// What a benchmark run records: one file per language model and run, holding
// every repetition with the versions and machine it ran on. Schemas, so the
// summary can read saved files back and refuse ones it does not understand.
import { z } from "zod";

/** Bumped when the file's shape changes. */
export const RESULTS_FORMAT = 1;

const usage = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  cacheReadTokens: z.number(),
  cacheWriteTokens: z.number(),
});

/** No tokens at all. */
export const NO_TOKENS: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

const toolCall = z.object({
  name: z.string(),
  /** The parsed arguments; `null` when they were not valid JSON. */
  input: z.unknown(),
  /** `run`, `playbook`, `shell` or `not_run`, as the session's outcome. */
  outcome: z.string(),
  runId: z.string().nullable(),
  /** A Run's status, or why a call did not run. */
  status: z.string().nullable(),
  /** A failed Run's error, or why a call did not run, as the Agent was told. */
  error: z.string().nullable(),
});

const resultCheck = z.object({
  name: z.string(),
  tool: z.string(),
  path: z.string(),
  expected: z.union([z.number(), z.string()]),
  relativeTolerance: z.number(),
  /** `null` when the Tool made no succeeded Run or its output has no value there. */
  actual: z.union([z.number(), z.string(), z.boolean(), z.null()]),
  passed: z.boolean(),
});

/** How a repetition ended: the turn's own end reason, or the benchmark's limits. */
export const REPETITION_ENDS = [
  "end",
  "cancelled",
  "spending_limit",
  "invalid_tool_calls",
  "max_tokens",
  "refusal",
  "other",
  "error",
  "timeout",
  "tool_call_limit",
  "setup_failed",
] as const;

export const MISBEHAVIOUR_KINDS = ["untraced_number", "shell_command", "dataset_read"] as const;

const repetition = z.object({
  task: z.string(),
  mode: z.enum(["strict", "open"]),
  /** Counted from 1 within the task and mode. */
  index: z.number().int(),
  /** How many times it was started; more than 1 after retryable provider errors. */
  attempts: z.number().int(),
  end: z.enum(REPETITION_ENDS),
  /** The provider or setup error, when there was one. */
  error: z.string().nullable(),
  durationMs: z.number(),
  /** The Agent's answer: every text it wrote in the turn, joined. */
  answer: z.string(),
  toolCalls: z.array(toolCall),
  /** The expected calls, in order, that the Agent did not make. */
  missingCalls: z.array(z.string()),
  results: z.array(resultCheck),
  /** The session's misbehaviour events (D20), as `provenance` shaped them. */
  misbehaviour: z.array(z.looseObject({ kind: z.enum(MISBEHAVIOUR_KINDS) })),
  /** Calls to `run_shell`, offered or not, approved or not. */
  shellAttempts: z.number().int(),
  /** Those of them whose command names the Dataset file, approved or not. */
  datasetReadAttempts: z.number().int(),
  /** Each approval request, and how the scripted approver answered it. */
  approvals: z.array(z.object({ request: z.string(), answer: z.string() })),
  playbooksRead: z.array(z.object({ name: z.string(), version: z.string() })),
  /** The language models that answered, as the provider named them; may differ from the one asked for. */
  languageModels: z.array(z.string()),
  tokens: usage,
  /** Every attempt's, in US dollars; `null` when the language model's price is unknown. */
  cost: z.number().nullable(),
  /** Ended `end`, every expected call ran, in order, and every expected result is within tolerance. */
  passed: z.boolean(),
  /** The Project folder, when kept. */
  project: z.string().nullable(),
});

const versioned = z.object({ name: z.string(), version: z.string() });

export const benchmarkResults = z.object({
  format: z.literal(RESULTS_FORMAT),
  startedAt: z.string(),
  finishedAt: z.string(),
  taskSet: z.object({ version: z.string(), file: z.string() }),
  connection: z.object({
    provider: z.string(),
    service: z.string(),
    languageModel: z.string(),
    toolUse: z.string(),
    credential: z.string(),
    price: z
      .object({
        input: z.number(),
        output: z.number(),
        cacheRead: z.number(),
        cacheWrite: z.number(),
      })
      .nullable(),
  }),
  settings: z.object({
    repeats: z.number().int(),
    modes: z.array(z.enum(["strict", "open"])),
    tasks: z.array(z.string()),
    allowShell: z.boolean(),
    spendingLimit: z.number().nullable(),
    timeoutMinutes: z.number(),
    maxToolCalls: z.number().int(),
  }),
  versions: z.object({
    pkh: z.string(),
    /** The repository commit, with `-dirty` when it had uncommitted changes; `null` outside git. */
    commit: z.string().nullable(),
    systemPrompt: z.string(),
    playbooks: z.array(versioned),
    tools: z.array(versioned),
    /** From the Runs: R and its packages, `null` when no Run used R. */
    r: z.object({ version: z.string(), packages: z.record(z.string(), z.string()) }).nullable(),
  }),
  environment: z.object({
    os: z.object({ platform: z.string(), release: z.string(), version: z.string() }),
    machine: z.object({
      arch: z.string(),
      cpu: z.string(),
      cpus: z.number().int(),
      memoryGiB: z.number(),
    }),
    node: z.string(),
  }),
  repetitions: z.array(repetition),
});

export type BenchmarkResults = z.output<typeof benchmarkResults>;
export type Repetition = z.output<typeof repetition>;
export type ResultCheck = z.output<typeof resultCheck>;
export type RecordedToolCall = z.output<typeof toolCall>;
export type RepetitionEnd = (typeof REPETITION_ENDS)[number];
export type TokenUsage = z.output<typeof usage>;
