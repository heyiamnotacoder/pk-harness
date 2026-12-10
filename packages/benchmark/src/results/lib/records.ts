// What a benchmark run records: one file per language model and run, holding
// every repetition with the versions and machine it ran on. Schemas, so the
// summary can read saved files back and refuse ones it does not understand.
import { z } from "zod";
import { environmentSchema, rVersionsSchema } from "../../machine/index.ts";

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

/** One aspect of the Final Model compared with the expert's: its structure, or a typical value. */
const modelAspect = z.object({
  /** Such as "Structure", "Covariate effects" or "CL (L/h)". */
  name: z.string(),
  /** The expert's, in words, or a typical value. */
  expected: z.union([z.number(), z.string()]),
  /** The Final Model's; a typical value in another unit is in words with its unit; `null` when it has none. */
  actual: z.union([z.number(), z.string(), z.null()]),
  /** For a typical value: the largest accepted |actual − expected| / expected; `null` for the rest. */
  relativeTolerance: z.number().nullable(),
  passed: z.boolean(),
});

/** A Model-building task's Final Model, compared with the expert's. */
const modelCheck = z.object({
  /** The Current Model when the repetition ended; `null` when no Model was chosen. */
  reference: z.string().nullable(),
  aspects: z.array(modelAspect),
  /** Every aspect matched. */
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
  /** A Model-building task's Final Model against the expert's; `null` for other tasks and in files written before there were any. */
  model: modelCheck.nullable().default(null),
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
  /** Ended `end`, every required expected call ran, in order, every expected result is within tolerance, and the Final Model matches the expert's (or an accepted variation of it). */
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
    r: rVersionsSchema,
  }),
  environment: environmentSchema,
  repetitions: z.array(repetition),
});

export type BenchmarkResults = z.output<typeof benchmarkResults>;
export type Repetition = z.output<typeof repetition>;
export type ResultCheck = z.output<typeof resultCheck>;
export type ModelCheck = z.output<typeof modelCheck>;
export type ModelAspectCheck = z.output<typeof modelAspect>;
export type RecordedToolCall = z.output<typeof toolCall>;
export type RepetitionEnd = (typeof REPETITION_ENDS)[number];
export type TokenUsage = z.output<typeof usage>;
