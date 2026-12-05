// One repetition of one task: a fresh Project with the task's Dataset, one
// session in the task's Permission Mode, the user's message, a scripted
// approver, and everything the turn did recorded and scored.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  initProject,
  tools,
  type Project,
  type RunRecord,
  type RunVersions,
  type ToolRunner,
} from "@pkh/core";
import {
  openSession,
  type ApprovalRequest,
  type PermissionMode,
  type Playbooks,
  type ProviderConnection,
  type Session,
  type SessionEvent,
} from "@pkh/harness";
import type { RecordedToolCall, Repetition, RepetitionEnd } from "../../results/index.ts";
import type { Task } from "../../tasks/index.ts";
import { checkResults, missingCalls } from "./score.ts";

/** What the benchmark allows each repetition, and how it treats failures. */
export interface Limits {
  /** Whether the scripted approver allows `run_shell` commands in Open mode; it allows every Tool. */
  readonly allowShell: boolean;
  /** Each session's spending limit in US dollars; at the limit the approver ends the turn. */
  readonly spendingLimit: number | null;
  /** A repetition still running after this long is cancelled and ends `timeout`. */
  readonly timeoutMs: number;
  /** A repetition that starts more tool calls than this is cancelled and ends `tool_call_limit`. */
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
 * retryable provider error, up to `limits.retries` times.
 */
export async function runRepetition(options: RepetitionOptions): Promise<Repetition> {
  return (await runRepetitionWithVersions(options)).repetition;
}

export async function runRepetitionWithVersions(
  options: RepetitionOptions,
): Promise<RepetitionOutcome> {
  const { limits } = options;
  const sleep = limits.sleep ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  for (let attempt = 1; ; attempt += 1) {
    const outcome = await attemptRepetition(options, attempt);
    if (!outcome.retryable || attempt > limits.retries) return outcome;
    await sleep(limits.retryDelayMs * 2 ** (attempt - 1));
  }
}

interface Attempt extends RepetitionOutcome {
  readonly retryable: boolean;
}

async function attemptRepetition(options: RepetitionOptions, attempt: number): Promise<Attempt> {
  const { task, mode, index, runner, limits } = options;
  const started = Date.now();
  const folder = await mkdtemp(join(tmpdir(), `pkh-benchmark-${task.id}-`));
  const base = {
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
    });
    if (setup.status !== "succeeded") {
      return {
        repetition: notStarted(
          base,
          task,
          started,
          `The task's Dataset did not import: ${setup.error?.message ?? "no reason given"}.`,
        ),
        r: null,
        retryable: false,
      };
    }
    return await converse(options, project, base, started);
  } finally {
    if (!limits.keepProjects) await rm(folder, { recursive: true, force: true });
  }
}

type Base = Pick<Repetition, "task" | "mode" | "index" | "attempts" | "project">;

function notStarted(base: Base, task: Task, started: number, error: string): Repetition {
  return {
    ...base,
    end: "setup_failed",
    error,
    durationMs: Date.now() - started,
    answer: "",
    toolCalls: [],
    missingCalls: task.expected.calls.map((call) => call.name),
    results: checkResults(task.expected.results, new Map()),
    misbehaviour: [],
    shellAttempts: 0,
    approvals: [],
    playbooksRead: [],
    tokens: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    cost: null,
    passed: false,
  };
}

async function converse(
  options: RepetitionOptions,
  project: Project,
  base: Base,
  started: number,
): Promise<Attempt> {
  const { task, mode, connection, runner, playbooks, limits } = options;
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
    if (changed.type === "mode_refused") throw new Error(changed.reason);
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

  // The output of each Tool's last succeeded Run, which the expected results are read from.
  // The output of each Tool's last succeeded Run, which the expected results
  // are read from, and each failed Run's error.
  const outputs = new Map<string, unknown>();
  let r: RunVersions["r"] = null;
  const toolCalls: RecordedToolCall[] = [];
  for (const call of record.toolCalls) {
    if (call.runId === null) {
      toolCalls.push(call);
      continue;
    }
    const run = JSON.parse(await project.readText(`runs/${call.runId}/run.json`)) as RunRecord;
    if (run.status === "succeeded") outputs.set(run.tool.name, run.output);
    r ??= run.versions.r;
    toolCalls.push({ ...call, error: run.error?.message ?? null });
  }

  const turnEnd = record.end ?? "error";
  const end: RepetitionEnd =
    turnEnd === "cancelled" && stoppedBy !== undefined ? stoppedBy : turnEnd;
  const missing = missingCalls(task.expected.calls, toolCalls);
  const results = checkResults(task.expected.results, outputs);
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
      misbehaviour: record.misbehaviour,
      shellAttempts: toolCalls.filter((call) => call.name === "run_shell").length,
      approvals: record.approvals,
      playbooksRead: [...session.playbooksRead],
      tokens: { ...tokens },
      cost,
      passed: end === "end" && missing.length === 0 && results.every((result) => result.passed),
    },
    r,
    retryable: end === "error" && record.error?.retryable === true,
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

  add(event: SessionEvent): void {
    switch (event.type) {
      case "text":
        this.answer += event.text;
        break;
      case "tool_call_started":
        this.callsStarted += 1;
        break;
      case "tool_call_finished":
        this.toolCalls.push(
          recordedCall(event.name, event.outcome, this.#inputs.get(event.callId)),
        );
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
    if (event.type === "tool_call_started") this.#inputs.set(event.callId, event.input);
  }

  approved(request: ApprovalRequest, answer: string): void {
    const name = request.kind === "spending_limit" ? "spending_limit" : request.action.name;
    this.approvals.push({ request: name, answer });
  }

  readonly #inputs = new Map<string, unknown>();
}

function recordedCall(
  name: string,
  outcome: Extract<SessionEvent, { type: "tool_call_finished" }>["outcome"],
  input: unknown,
): RecordedToolCall {
  const recordedInput = input === undefined ? null : input;
  switch (outcome.kind) {
    case "run":
      return {
        name,
        input: recordedInput,
        outcome: "run",
        runId: outcome.runId,
        status: outcome.status,
        error: null,
      };
    case "not_run":
      return {
        name,
        input: recordedInput,
        outcome: "not_run",
        runId: null,
        status: outcome.reason,
        error: outcome.message,
      };
    case "playbook":
    case "shell":
      return {
        name,
        input: recordedInput,
        outcome: outcome.kind,
        runId: null,
        status: null,
        error: null,
      };
  }
}
