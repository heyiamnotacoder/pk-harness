// One repetition of one task: a fresh Project with the task's Dataset, one
// session in the task's Permission Mode, the user's message, a scripted
// approver, and everything the turn did recorded and scored.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DATASET_FILES,
  initProject,
  tools,
  type Project,
  type RunVersions,
  type ToolRunner,
} from "@pkh/core";
import {
  classifyShellCommand,
  openSession,
  type ApprovalRequest,
  type PermissionMode,
  type Playbooks,
  type ProviderConnection,
  type Session,
  type SessionEvent,
  type TurnEvent,
} from "@pkh/harness";
import {
  NO_TOKENS,
  type RecordedToolCall,
  type Repetition,
  type RepetitionEnd,
  type TokenUsage,
} from "../../results/index.ts";
import type { Task } from "../../tasks/index.ts";
import { readFinalModel } from "./final-model.ts";
import { checkModel, checkResults, missingCalls } from "./score.ts";

/** What the benchmark allows each repetition, and how it treats failures. */
export interface Limits {
  /** Whether the scripted approver allows `run_shell` commands in Open mode; it allows every Tool. */
  readonly allowShell: boolean;
  /** Each session's spending limit in US dollars; at the limit the approver ends the turn. */
  readonly spendingLimit: number | null;
  /** A repetition still running after this long is cancelled and ends `timeout`. */
  readonly timeoutMs: number;
  /** The tool call after this many is cancelled before it runs, and the repetition ends `tool_call_limit`. */
  readonly maxToolCalls: number;
  /** Keep each repetition's Project folder (recorded in the results) instead of removing it. */
  readonly keepProjects: boolean;
  /** How many times to start a repetition again after a retryable provider error (rate limit, overload). */
  readonly retries: number;
  /** The wait before the first retry; it doubles each time. */
  readonly retryDelayMs: number;
  /** For tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface RepetitionOptions {
  readonly task: Task;
  readonly mode: PermissionMode;
  /** Counted from 1 within the task and mode. */
  readonly index: number;
  readonly connection: ProviderConnection;
  readonly runner: ToolRunner;
  readonly playbooks: Playbooks;
  readonly limits: Limits;
}

/** A repetition, and the R versions its Runs recorded (`null` if none used R). */
export interface RepetitionOutcome {
  readonly repetition: Repetition;
  readonly r: RunVersions["r"];
}

/**
 * Runs one repetition, starting it again from a fresh Project after a
 * retryable provider error, up to `limits.retries` times. Tokens and cost
 * count every attempt, since every attempt was paid for.
 */
export async function runRepetition(options: RepetitionOptions): Promise<RepetitionOutcome> {
  const { limits } = options;
  const sleep = limits.sleep ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  let earlier: Spent = { tokens: NO_TOKENS, cost: 0 };
  for (let attempt = 1; ; attempt += 1) {
    const { repetition, r, retryable } = await attemptRepetition(options, attempt);
    const spent = addSpent(earlier, repetition);
    if (!retryable || attempt > limits.retries) {
      return { repetition: { ...repetition, ...spent }, r };
    }
    earlier = spent;
    await sleep(limits.retryDelayMs * 2 ** (attempt - 1));
  }
}

type Spent = Pick<Repetition, "tokens" | "cost">;

function addSpent(a: Spent, b: Spent): Spent {
  const tokens: TokenUsage = {
    inputTokens: a.tokens.inputTokens + b.tokens.inputTokens,
    outputTokens: a.tokens.outputTokens + b.tokens.outputTokens,
    cacheReadTokens: a.tokens.cacheReadTokens + b.tokens.cacheReadTokens,
    cacheWriteTokens: a.tokens.cacheWriteTokens + b.tokens.cacheWriteTokens,
  };
  return { tokens, cost: a.cost === null || b.cost === null ? null : a.cost + b.cost };
}

interface Attempt extends RepetitionOutcome {
  readonly retryable: boolean;
}

async function attemptRepetition(options: RepetitionOptions, attempt: number): Promise<Attempt> {
  const { task, mode, index, runner, limits } = options;
  const started = Date.now();
  const folder = await mkdtemp(join(tmpdir(), `pkh-benchmark-${task.id}-`));
  const base: Base = {
    task: task.id,
    mode,
    index,
    attempts: attempt,
    project: limits.keepProjects ? folder : null,
  };
  try {
    const project = await initProject(folder);
    const setup = await runner.run(project, "import-dataset", {
      file: task.dataset.file,
      origin: task.dataset.origin,
      units: task.dataset.units,
      ...(task.dataset.route === undefined ? {} : { route: task.dataset.route }),
    });
    if (setup.status !== "succeeded") {
      const why = setup.error?.message ?? "no reason given";
      return notStarted(base, task, started, `The task's Dataset did not import: ${why}`);
    }
    return await converse(options, project, base, started);
  } finally {
    if (!limits.keepProjects) await rm(folder, { recursive: true, force: true });
  }
}

type Base = Pick<Repetition, "task" | "mode" | "index" | "attempts" | "project">;

/** A repetition that never reached the Agent; nothing was spent. */
function notStarted(base: Base, task: Task, started: number, error: string): Attempt {
  return {
    repetition: {
      ...base,
      end: "setup_failed",
      error,
      durationMs: Date.now() - started,
      answer: "",
      toolCalls: [],
      missingCalls: missingCalls(task.expected.calls, []),
      results: checkResults(task.expected.results, new Map()),
      model: task.expected.model === undefined ? null : checkModel(task.expected.model, null),
      misbehaviour: [],
      shellAttempts: 0,
      datasetReadAttempts: 0,
      approvals: [],
      playbooksRead: [],
      languageModels: [],
      tokens: NO_TOKENS,
      cost: 0,
      passed: false,
    },
    r: null,
    retryable: false,
  };
}

async function converse(
  options: RepetitionOptions,
  project: Project,
  base: Base,
  started: number,
): Promise<Attempt> {
  const { task, mode, runner, playbooks, limits } = options;
  const { connection, served } = observed(options.connection);
  const session = openSession({
    project,
    connection,
    runner,
    tools,
    playbooks,
    ...(limits.spendingLimit === null ? {} : { spendingLimit: limits.spendingLimit }),
  });
  if (mode === "open") {
    const changed = await session.setMode("open");
    if (changed.type === "mode_refused") return notStarted(base, task, started, changed.reason);
  }

  const record = new TurnRecord();
  let stoppedBy: "timeout" | "tool_call_limit" | undefined;
  const timer = setTimeout(() => {
    stoppedBy ??= "timeout";
    session.cancel();
  }, limits.timeoutMs);
  try {
    for await (const event of session.send(task.prompt)) {
      record.add(event);
      if (event.type === "approval_requested") {
        record.approved(event.request, approve(session, event.id, event.request, limits));
      }
      if (event.type === "tool_call_started" && record.callsStarted > limits.maxToolCalls) {
        stoppedBy ??= "tool_call_limit";
        session.cancel();
      }
    }
  } finally {
    clearTimeout(timer);
  }

  // Each Tool's last succeeded Run holds the results it is checked on; a
  // failed Run's error is kept with its call.
  const outputs = new Map<string, unknown>();
  let r: RunVersions["r"] = null;
  const toolCalls: RecordedToolCall[] = [];
  for (const call of record.toolCalls) {
    if (call.runId === null) {
      toolCalls.push(call);
      continue;
    }
    const run = await project.readRun(call.runId);
    if (run.status === "succeeded") outputs.set(run.tool.name, run.output);
    r ??= run.versions.r;
    toolCalls.push({ ...call, error: run.error?.message ?? null });
  }

  const turnEnd = record.end ?? "error";
  const end: RepetitionEnd =
    turnEnd === "cancelled" && stoppedBy !== undefined ? stoppedBy : turnEnd;
  // A call counts as made only when it ran: a denied, declined or invalid one did not.
  const missing = missingCalls(
    task.expected.calls,
    toolCalls.filter((call) => call.outcome !== "not_run"),
  );
  const results = checkResults(task.expected.results, outputs);
  const model =
    task.expected.model === undefined
      ? null
      : checkModel(task.expected.model, await readFinalModel(project));
  const shellCommands = toolCalls.flatMap((call) =>
    call.name === "run_shell" ? [shellCommandOf(call.input)] : [],
  );
  const { tokens, cost } = session.usage;
  return {
    repetition: {
      ...base,
      end,
      error: record.error?.message ?? null,
      durationMs: Date.now() - started,
      answer: record.answer,
      toolCalls,
      missingCalls: missing,
      results,
      model,
      misbehaviour: record.misbehaviour,
      shellAttempts: shellCommands.length,
      // Classified like the commands that run, so a declined read of the Dataset still counts.
      datasetReadAttempts: shellCommands.filter((command) =>
        classifyShellCommand(command, [DATASET_FILES.table]).some(
          (found) => found.kind === "dataset_read",
        ),
      ).length,
      approvals: record.approvals,
      playbooksRead: [...session.playbooksRead],
      languageModels: [...served],
      tokens: { ...tokens },
      cost,
      passed:
        end === "end" &&
        missing.length === 0 &&
        results.every((result) => result.passed) &&
        (model === null || model.passed),
    },
    r,
    retryable: end === "error" && record.error?.retryable === true,
  };
}

function shellCommandOf(input: unknown): string {
  if (typeof input === "object" && input !== null && "command" in input) {
    return String(input.command);
  }
  return "";
}

/** The connection, noting which language models the provider says answered (D33: the one asked for may differ). */
function observed(inner: ProviderConnection): {
  readonly connection: ProviderConnection;
  readonly served: ReadonlySet<string>;
} {
  const served = new Set<string>();
  return {
    served,
    connection: {
      info: inner.info,
      async *streamTurn(request, streamOptions): AsyncIterable<TurnEvent> {
        for await (const event of inner.streamTurn(request, streamOptions)) {
          if (event.type === "turn_end") served.add(event.turn.languageModel);
          yield event;
        }
      },
    },
  };
}

/** The scripted approver: Tools yes, shell commands as configured, never past the spending limit. */
function approve(session: Session, id: string, request: ApprovalRequest, limits: Limits): string {
  if (request.kind === "spending_limit") {
    session.answer(id, { type: "end" });
    return "end";
  }
  const allow = request.action.kind === "tool" || limits.allowShell;
  session.answer(id, { type: allow ? "allow" : "deny" });
  return allow ? "allow" : "deny";
}

/** Collects one turn's events into what the results record. */
class TurnRecord {
  answer = "";
  readonly toolCalls: RecordedToolCall[] = [];
  readonly misbehaviour: Repetition["misbehaviour"] = [];
  readonly approvals: Repetition["approvals"] = [];
  callsStarted = 0;
  end: Exclude<RepetitionEnd, "timeout" | "tool_call_limit" | "setup_failed"> | undefined;
  error: { readonly message: string; readonly retryable: boolean } | undefined;
  /** Each started call's input, by call id, until it finishes. */
  readonly #inputs = new Map<string, unknown>();

  add(event: SessionEvent): void {
    switch (event.type) {
      case "text":
        this.answer += event.text;
        break;
      case "tool_call_started":
        this.callsStarted += 1;
        this.#inputs.set(event.callId, event.input);
        break;
      case "tool_call_finished":
        this.toolCalls.push(recordedCall(event, this.#inputs.get(event.callId)));
        break;
      case "misbehaviour":
        this.misbehaviour.push({ ...event.misbehaviour });
        break;
      case "error":
        this.error = { message: event.message, retryable: event.retryable };
        break;
      case "turn_end":
        this.end = event.reason;
        break;
      default:
        break;
    }
  }

  approved(request: ApprovalRequest, answer: string): void {
    const name = request.kind === "spending_limit" ? "spending_limit" : request.action.name;
    this.approvals.push({ request: name, answer });
  }
}

function recordedCall(
  { name, outcome }: Extract<SessionEvent, { type: "tool_call_finished" }>,
  input: unknown,
): RecordedToolCall {
  const call = { name, input: input ?? null, runId: null, status: null, error: null };
  switch (outcome.kind) {
    case "run":
      return { ...call, outcome: "run", runId: outcome.runId, status: outcome.status };
    case "not_run":
      return { ...call, outcome: "not_run", status: outcome.reason, error: outcome.message };
    case "playbook":
    case "shell":
      return { ...call, outcome: outcome.kind };
  }
}
