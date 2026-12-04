// The session and its agent loop (D19, D32): turns through the provider
// contract, one Tool call at a time through core's runner, cancellation, and
// the spending limit. It never prints: everything goes out as events.
import {
  ToolInputError,
  UnknownToolError,
  type Project,
  type RunRecord,
  type ToolRegistry,
  type ToolRunner,
} from "@pkh/core";
import {
  ProviderError,
  type AssistantMessage,
  type AssistantTurn,
  type Message,
  type ProviderConnection,
  type ToolCall,
  type ToolDefinition,
  type ToolResult,
} from "../../providers/index.ts";
import { systemPrompt, type SystemPrompt } from "../../conversation/index.ts";
import type { PlaybookEntry, Playbooks } from "../../playbooks/index.ts";
import { decide, runForAgent, type RequestedAction } from "../../policy/index.ts";
import type {
  ApprovalAnswer,
  ApprovalRequest,
  SessionEvent,
  SessionUsage,
  ToolCallOutcome,
  TurnEndReason,
} from "../events.ts";
import { harnessActions, type HarnessAction } from "./harness-actions.ts";
import { toolDefinitions } from "./tool-list.ts";
import { UsageCounter } from "./usage.ts";

export interface SessionOptions {
  /** The Project every Tool call runs in. */
  readonly project: Project;
  readonly connection: ProviderConnection;
  /** Core's Tool runner, and the registry of the Tools it runs. */
  readonly runner: ToolRunner;
  readonly tools: ToolRegistry;
  /**
   * The Playbooks the Agent may read, fixed for the session. The system
   * prompt lists their names and descriptions; `read_playbook` returns their text.
   */
  readonly playbooks: Playbooks;
  /** The most the session may spend, in US dollars. */
  readonly spendingLimit?: number;
}

/** A conversation with the Agent about one Project. */
export interface Session {
  /**
   * Send a user message and read the turn's events as they happen; the last
   * is always `turn_end`. The turn starts when its events are first read. One
   * turn at a time: reading a second `send` while a turn runs fails. Stopping
   * the iteration early cancels the turn. A turn that ends without an answer
   * leaves its user message in the conversation; providers take consecutive
   * user messages as one.
   */
  send(text: string): AsyncIterable<SessionEvent>;
  /** Answer the turn's open approval request. */
  answer(requestId: string, answer: ApprovalAnswer): void;
  /** Cancel the running turn: its streamed response, a running Tool and any open approval. Does nothing between turns. */
  cancel(): void;
  /** Tokens and cost so far. */
  readonly usage: SessionUsage;
  readonly spendingLimit: number | undefined;
  /** The version of the system prompt the Agent was given, for the transcript (D33). */
  readonly systemPromptVersion: string;
  /** Each Playbook the Agent has read, once, in the order first read, for the transcript (D33). */
  readonly playbooksRead: readonly Pick<PlaybookEntry, "name" | "version">[];
}

export function openSession(options: SessionOptions): Session {
  return new AgentSession(options);
}

/** A language model weak at tool use may make this many invalid calls in a row before the turn ends. */
const INVALID_CALLS_IN_A_ROW = 3;

const CANCELLED_BEFORE_RUN = "The user cancelled the turn before this call finished.";

interface OpenApproval {
  readonly id: string;
  readonly request: ApprovalRequest;
  readonly resolve: (answer: ApprovalAnswer | undefined) => void;
}

/** Tool calls of the last assistant turn that still need their results. */
interface OpenCalls {
  readonly calls: readonly ToolCall[];
  readonly results: ToolResult[];
}

type NotRunReason = Extract<ToolCallOutcome, { kind: "not_run" }>["reason"];

interface CallResult {
  readonly result: ToolResult;
  readonly outcome: ToolCallOutcome;
}

class AgentSession implements Session {
  readonly #options: SessionOptions;
  readonly #system: SystemPrompt;
  readonly #actions: ReadonlyMap<string, HarnessAction>;
  /** Core's Tools, then the harness actions. */
  readonly #tools: readonly ToolDefinition[];
  readonly #playbooksRead = new Map<string, string>();
  readonly #usage: UsageCounter;
  readonly #messages: Message[] = [];
  #spendingLimit: number | undefined;
  /** Aborts the running turn; set while a turn runs. */
  #turnAbort: AbortController | undefined;
  #openCalls: OpenCalls | undefined;
  #approval: OpenApproval | undefined;
  #approvalCount = 0;
  #warnedUnenforceable = false;

  constructor(options: SessionOptions) {
    this.#options = options;
    // Strict until Permission Modes (M2-4) let the user switch.
    this.#system = systemPrompt({
      playbooks: options.playbooks.catalogue,
      permissionMode: "strict",
    });
    this.#actions = harnessActions(options.playbooks);
    this.#tools = [
      ...toolDefinitions(options.tools),
      ...[...this.#actions.values()].map((action) => action.definition),
    ];
    this.#usage = new UsageCounter(options.connection.info.price);
    this.#spendingLimit = options.spendingLimit;
  }

  get usage(): SessionUsage {
    return this.#usage.total;
  }

  get spendingLimit(): number | undefined {
    return this.#spendingLimit;
  }

  get systemPromptVersion(): string {
    return this.#system.version;
  }

  get playbooksRead(): readonly Pick<PlaybookEntry, "name" | "version">[] {
    return [...this.#playbooksRead].map(([name, version]) => ({ name, version }));
  }

  send(text: string): AsyncIterable<SessionEvent> {
    return this.#turnEvents(text);
  }

  cancel(): void {
    this.#turnAbort?.abort();
  }

  answer(requestId: string, answer: ApprovalAnswer): void {
    const approval = this.#approval;
    if (approval?.id !== requestId) {
      throw new Error(`There is no open approval request "${requestId}".`);
    }
    const expected =
      approval.request.kind === "action" ? ["allow", "deny"] : ["raise_limit", "end"];
    if (!expected.includes(answer.type)) {
      throw new Error(
        `Answer a ${approval.request.kind} request with ${expected.join(" or ")}, not ${answer.type}.`,
      );
    }
    if (answer.type === "raise_limit" && !(Number.isFinite(answer.limit) && answer.limit > 0)) {
      throw new Error(`A spending limit must be a positive number of US dollars.`);
    }
    approval.resolve(answer);
  }

  async *#turnEvents(text: string): AsyncGenerator<SessionEvent> {
    if (this.#turnAbort !== undefined) {
      throw new Error("A turn is already running: read it to its turn_end, or cancel it.");
    }
    const controller = new AbortController();
    this.#turnAbort = controller;
    try {
      if (this.#spendingLimit !== undefined && !this.#usage.priced && !this.#warnedUnenforceable) {
        this.#warnedUnenforceable = true;
        const { service, languageModel } = this.#options.connection.info;
        yield {
          type: "warning",
          code: "spending_limit_unenforceable",
          message: `The price of ${languageModel} at ${service} is unknown, so only tokens are counted and the spending limit cannot be enforced. Add its price to your pk-harness settings to enforce it.`,
        };
      }
      this.#messages.push({ role: "user", text });
      let reason: TurnEndReason;
      try {
        reason = yield* this.#loop(controller.signal);
      } catch (error) {
        if (isCancelled(controller.signal)) {
          reason = "cancelled";
        } else {
          yield {
            type: "error",
            message: error instanceof Error ? error.message : String(error),
            retryable: error instanceof ProviderError && error.retryable,
          };
          reason = "error";
        }
      }
      this.#closeOpenCalls(
        reason === "cancelled" ? CANCELLED_BEFORE_RUN : "Not run: the turn ended first.",
      );
      yield { type: "turn_end", reason };
    } finally {
      // Also reached when the reader stops early: stop whatever is still running.
      controller.abort();
      this.#closeOpenCalls("Not run: the turn ended first.");
      this.#turnAbort = undefined;
    }
  }

  async *#loop(signal: AbortSignal): AsyncGenerator<SessionEvent, TurnEndReason> {
    const { connection } = this.#options;
    let invalidInARow = 0;
    for (;;) {
      if (!(yield* this.#withinSpendingLimit(signal))) {
        return isCancelled(signal) ? "cancelled" : "spending_limit";
      }

      let turn: AssistantTurn | undefined;
      const request = {
        system: this.#system.text,
        messages: [...this.#messages],
        tools: this.#tools,
      };
      for await (const event of connection.streamTurn(request, { signal })) {
        if (event.type === "text") yield { type: "text", text: event.text };
        else turn = event.turn;
      }
      if (turn === undefined) throw new Error("The provider ended the turn without finishing it.");

      // From here every tool call of the turn needs a result before the next message.
      this.#messages.push(assistantMessage(turn));
      if (turn.toolCalls.length > 0) this.#openCalls = { calls: turn.toolCalls, results: [] };
      if (turn.usage !== null) {
        this.#usage.add(turn.usage);
        yield { type: "usage", request: turn.usage, total: this.#usage.total };
      }
      if (isCancelled(signal)) return "cancelled";
      const open = this.#openCalls;
      if (open === undefined) return endReason(turn);
      if (turn.stopReason === "max_tokens") {
        this.#closeOpenCalls(
          "Not run: your answer reached the output limit before this call was complete.",
        );
        return "max_tokens";
      }

      // One call at a time (D32), each through policy and core's runner.
      for (const call of turn.toolCalls) {
        if (isCancelled(signal)) return "cancelled";
        yield { type: "tool_call_started", callId: call.id, name: call.name, input: call.input };
        const { result, outcome } = yield* this.#runCall(call, signal);
        open.results.push(result);
        yield { type: "tool_call_finished", callId: call.id, name: call.name, outcome };

        if (outcome.kind === "not_run" && outcome.reason === "invalid") {
          invalidInARow += 1;
          if (connection.info.toolUse === "weak") {
            yield {
              type: "warning",
              code: "invalid_tool_call",
              message: `${connection.info.languageModel} is weak at tool use and made an invalid call (${String(invalidInARow)} in a row; the turn ends at ${String(INVALID_CALLS_IN_A_ROW)}).`,
            };
            if (invalidInARow >= INVALID_CALLS_IN_A_ROW) return "invalid_tool_calls";
          }
        } else if (outcome.kind !== "not_run") {
          invalidInARow = 0;
        }
      }
      this.#closeOpenCalls("Not run.");
    }
  }

  /** Whether the next request may go out, asking the user when it would exceed the limit. */
  async *#withinSpendingLimit(signal: AbortSignal): AsyncGenerator<SessionEvent, boolean> {
    for (;;) {
      const limit = this.#spendingLimit;
      const spent = this.#usage.total.cost;
      if (limit === undefined || spent === null) return true;
      const nextRequestEstimate = this.#usage.lastRequestCost;
      if (spent < limit && spent + nextRequestEstimate <= limit) return true;
      const answer = yield* this.#ask(
        { kind: "spending_limit", spent, limit, nextRequestEstimate },
        signal,
      );
      if (answer?.type !== "raise_limit") return false;
      this.#spendingLimit = answer.limit;
    }
  }

  async *#runCall(call: ToolCall, signal: AbortSignal): AsyncGenerator<SessionEvent, CallResult> {
    const notRun = (reason: NotRunReason, message: string): CallResult => ({
      result: { callId: call.id, content: message, isError: true },
      outcome: { kind: "not_run", reason, message },
    });
    if (isCancelled(signal)) return notRun("cancelled", CANCELLED_BEFORE_RUN);
    if (call.input === undefined) {
      return notRun(
        "invalid",
        `The arguments of this call to "${call.name}" are not valid JSON. Call it again with a JSON object as its arguments.`,
      );
    }

    const harnessAction = this.#actions.get(call.name);
    const action: RequestedAction =
      harnessAction === undefined
        ? { kind: "tool", name: call.name }
        : { kind: "harness_action", name: call.name };
    const decision = decide(action);
    if (decision.outcome === "deny") return notRun("denied", decision.reason);
    if (decision.outcome === "ask") {
      const answer = yield* this.#ask({ kind: "action", action, reason: decision.reason }, signal);
      if (answer === undefined) return notRun("cancelled", CANCELLED_BEFORE_RUN);
      if (answer.type !== "allow") return notRun("declined", "The user declined this call.");
    }

    if (harnessAction !== undefined) {
      const { content, outcome } = await harnessAction.run(call.input);
      if (outcome.kind === "playbook" && !this.#playbooksRead.has(outcome.name)) {
        this.#playbooksRead.set(outcome.name, outcome.version);
      }
      return { result: { callId: call.id, content, isError: outcome.kind === "not_run" }, outcome };
    }

    const { runner, project, tools } = this.#options;
    let run: RunRecord;
    try {
      // The runner validates the input and records nothing when it is invalid.
      run = await runner.run(project, call.name, call.input, { signal });
    } catch (error) {
      if (error instanceof ToolInputError || error instanceof UnknownToolError) {
        return notRun("invalid", error.message);
      }
      throw error;
    }
    return {
      result: {
        callId: call.id,
        content: JSON.stringify(runForAgent(run, tools)),
        isError: run.status === "failed",
      },
      outcome: { kind: "run", runId: run.id, status: run.status, summary: run.summary },
    };
  }

  /** Put a request to the user in the stream and wait for the answer; `undefined` if cancelled. */
  async *#ask(
    request: ApprovalRequest,
    signal: AbortSignal,
  ): AsyncGenerator<SessionEvent, ApprovalAnswer | undefined> {
    this.#approvalCount += 1;
    const id = `approval-${String(this.#approvalCount)}`;
    let resolveAnswer: (answer: ApprovalAnswer | undefined) => void = () => undefined;
    const answered = new Promise<ApprovalAnswer | undefined>((resolve) => {
      resolveAnswer = resolve;
    });
    const onAbort = () => {
      resolveAnswer(undefined);
    };
    this.#approval = { id, request, resolve: resolveAnswer };
    if (isCancelled(signal)) onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      yield { type: "approval_requested", id, request };
      return await answered;
    } finally {
      signal.removeEventListener("abort", onAbort);
      this.#approval = undefined;
    }
  }

  /**
   * Answer every call of the last assistant turn that has no result yet with
   * `message`, and add the results to the conversation: every provider needs
   * each tool call answered before the next message.
   */
  #closeOpenCalls(message: string): void {
    const open = this.#openCalls;
    if (open === undefined) return;
    this.#openCalls = undefined;
    const answered = new Set(open.results.map((result) => result.callId));
    const results = [
      ...open.results,
      ...open.calls
        .filter((call) => !answered.has(call.id))
        .map((call) => ({ callId: call.id, content: message, isError: true })),
    ];
    this.#messages.push({ role: "tool_results", results });
  }
}

/** The turn as a message of the conversation, without its usage and stop reason. */
function assistantMessage(turn: AssistantTurn): AssistantMessage {
  return {
    role: "assistant",
    text: turn.text,
    toolCalls: turn.toolCalls,
    ...(turn.native === undefined ? {} : { native: turn.native }),
  };
}

function endReason(turn: AssistantTurn): TurnEndReason {
  switch (turn.stopReason) {
    case "end":
    case "tool_calls":
      return "end";
    case "max_tokens":
    case "refusal":
    case "other":
      return turn.stopReason;
  }
}

/** Read through a call, so that TypeScript does not keep a check's narrowing across awaits. */
function isCancelled(signal: AbortSignal): boolean {
  return signal.aborted;
}
