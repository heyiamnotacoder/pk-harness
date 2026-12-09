// The session and its agent loop (D19, D32): turns through the provider
// contract, one Tool call at a time through core's runner, cancellation, and
// the spending limit. It never prints: everything goes out as events.
import {
  DATASET_FILES,
  readDatasetOrigin,
  ToolInputError,
  ToolPreviewError,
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
  type ToolImage,
  type ToolResult,
} from "../../providers/index.ts";
import {
  contextTokens,
  estimateTokens,
  nearContextWindow,
  projectState,
  startTranscript,
  systemPrompt,
  SYSTEM_PROMPT_VERSION,
  type Transcript,
  type TranscriptWriter,
} from "../../conversation/index.ts";
import type { PlaybookRead, Playbooks } from "../../playbooks/index.ts";
import {
  decide,
  imagesForAgent,
  permittedMode,
  runForAgent,
  type PermissionMode,
  type PolicyContext,
  type RequestedAction,
} from "../../policy/index.ts";
import { checkProvenance, classifyShellCommand } from "../../provenance/index.ts";
import type {
  ApprovalAnswer,
  ApprovalAnswered,
  ApprovalRequest,
  ModeEvent,
  SessionEvent,
  SessionUsage,
  ToolCallOutcome,
  TurnEndReason,
} from "../events.ts";
import { shownToAgent } from "./shown.ts";
import { READ_PLAYBOOK, readPlaybook } from "./playbook.ts";
import { RUN_SHELL, runShellCommand, shellCommand } from "./shell.ts";
import { toolLists } from "./tool-list.ts";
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
  /**
   * A saved transcript to continue: the session starts with its conversation
   * (`readTranscript`), and its own transcript names the one it resumed.
   */
  readonly resume?: Transcript;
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
  /**
   * The Permission Mode (D15). Every session starts in Strict mode; a Project
   * whose Dataset is patient-derived stays in it (D30).
   */
  readonly mode: PermissionMode;
  /**
   * Switch the Permission Mode, also during a turn: it applies from the next
   * request and the next tool call. Returns the change, or the refusal and its
   * reason when the Project is locked to Strict.
   */
  setMode(mode: PermissionMode): Promise<ModeEvent>;
  /** Tokens and cost so far. */
  readonly usage: SessionUsage;
  readonly spendingLimit: number | undefined;
  /** The version of the system prompt the Agent is given, for the transcript (D33). */
  readonly systemPromptVersion: string;
  /** Each Playbook the Agent has read, once, in the order first read, for the transcript (D33). */
  readonly playbooksRead: readonly PlaybookRead[];
  /**
   * The session's transcript (D33), saved to the Project as
   * `transcripts/<id>.jsonl` and committed at each turn's end, at each
   * compaction and on `close`. A session without a turn saves none.
   */
  readonly transcriptId: string;
  /** End the session: record the Playbooks read and the usage, and commit the transcript. */
  close(): Promise<void>;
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
  readonly #toolLists: Record<PermissionMode, readonly ToolDefinition[]>;
  #mode: PermissionMode = "strict";
  readonly #playbooksRead = new Map<string, string>();
  readonly #usage: UsageCounter;
  readonly #messages: Message[] = [];
  /** The running turn's text so far: all its `text` events joined. */
  #turnText = "";
  /** The system prompt of the last request: part of what the Agent was shown. */
  #lastSystem = "";
  #spendingLimit: number | undefined;
  /** Aborts the running turn; set while a turn runs. */
  #turnAbort: AbortController | undefined;
  #openCalls: OpenCalls | undefined;
  #approval: OpenApproval | undefined;
  #approvalCount = 0;
  #warnedUnenforceable = false;
  #warnedNoContextWindow = false;
  readonly #transcript: TranscriptWriter;
  /** Turns sent so far; a session without one saves no transcript. */
  #turns = 0;
  #closed = false;
  /** Where the running turn starts in the conversation: compaction keeps it and what follows. */
  #turnStart = 0;
  /** How many messages before the turn are a Project State summary rather than earlier turns: 0 or 1. */
  #summaryLength = 0;
  /** The tokens the conversation held at the last request, measured from its usage. */
  #lastContextTokens: number | undefined;

  constructor(options: SessionOptions) {
    this.#options = options;
    this.#toolLists = toolLists(options.tools, options.playbooks);
    this.#usage = new UsageCounter(options.connection.info.price);
    this.#spendingLimit = options.spendingLimit;
    const { provider, service, languageModel, credential } = options.connection.info;
    this.#transcript = startTranscript(options.project, {
      provider,
      service,
      languageModel,
      credential,
      systemPromptVersion: SYSTEM_PROMPT_VERSION,
      permissionMode: this.#mode,
      resumedFrom: options.resume?.id ?? null,
    });
    if (options.resume !== undefined) this.#resume(options.resume);
  }

  /**
   * Start from a saved conversation. The new transcript repeats it, a summary
   * as a compaction, so it stands on its own; and the conversation is measured
   * against the context window before the first request.
   */
  #resume({ messages, summarized }: Transcript): void {
    const [first, ...rest] = messages;
    if (summarized && first?.role === "user") {
      this.#messages.push(first);
      this.#transcript.compaction(first.text, 0);
      this.#summaryLength = 1;
      for (const message of rest) this.#push(message);
    } else {
      for (const message of messages) this.#push(message);
    }
    this.#lastContextTokens = estimateTokens({ system: "", messages, tools: [] });
  }

  get transcriptId(): string {
    return this.#transcript.id;
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.cancel();
    if (this.#turns === 0) return;
    await this.#transcript.close({ playbooksRead: this.playbooksRead, usage: this.usage });
  }

  get usage(): SessionUsage {
    return this.#usage.total;
  }

  get spendingLimit(): number | undefined {
    return this.#spendingLimit;
  }

  get systemPromptVersion(): string {
    return SYSTEM_PROMPT_VERSION;
  }

  get playbooksRead(): readonly PlaybookRead[] {
    return [...this.#playbooksRead].map(([name, version]) => ({ name, version }));
  }

  get mode(): PermissionMode {
    return this.#mode;
  }

  async setMode(mode: PermissionMode): Promise<ModeEvent> {
    // Going to Strict needs no Origin, so it works even if the Dataset cannot be read.
    if (mode === "open") {
      const permitted = permittedMode(mode, await readDatasetOrigin(this.#options.project));
      if (permitted.locked) {
        return this.#record({ type: "mode_refused", requested: mode, reason: permitted.reason });
      }
    }
    this.#mode = mode;
    return this.#record({ type: "mode_changed", mode, cause: "user" });
  }

  send(text: string): AsyncIterable<SessionEvent> {
    return this.#recorded(this.#turnEvents(text));
  }

  /** Record what the session reports outside a turn's stream, and return it. */
  #record(event: ModeEvent): ModeEvent {
    this.#transcript.event(event);
    return event;
  }

  /**
   * The turn's events, each recorded in the transcript but the streamed text
   * (the assistant message holds it), and the transcript saved before `turn_end`.
   */
  async *#recorded(events: AsyncIterable<SessionEvent>): AsyncGenerator<SessionEvent> {
    for await (const event of events) {
      if (event.type !== "text") this.#transcript.event(event);
      if (event.type === "turn_end") {
        const failure = await this.#save();
        if (failure !== undefined) yield failure;
      }
      yield event;
    }
  }

  /** Commit the transcript so far; a failure is a warning, and the next save tries again. */
  async #save(): Promise<SessionEvent | undefined> {
    try {
      await this.#transcript.save();
      return undefined;
    } catch (error) {
      return {
        type: "warning",
        code: "transcript_not_saved",
        message: `The transcript could not be saved to the Project (${error instanceof Error ? error.message : String(error)}). It is saved again at the next turn's end.`,
      };
    }
  }

  /** Add a message to the conversation and the transcript, with the language model that wrote it. */
  #push(message: Message, languageModel?: string): void {
    this.#messages.push(message);
    this.#transcript.message(message, languageModel);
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
    const answered: ApprovalAnswered = { type: "approval_answered", id: requestId, answer };
    this.#transcript.event(answered);
    approval.resolve(answer);
  }

  async *#turnEvents(text: string): AsyncGenerator<SessionEvent> {
    if (this.#turnAbort !== undefined) {
      throw new Error("A turn is already running: read it to its turn_end, or cancel it.");
    }
    if (this.#closed) throw new Error("The session is closed.");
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
      if (this.#options.connection.info.contextWindow === null && !this.#warnedNoContextWindow) {
        this.#warnedNoContextWindow = true;
        const { service, languageModel } = this.#options.connection.info;
        yield {
          type: "warning",
          code: "context_window_unknown",
          message: `The context window of ${languageModel} at ${service} is unknown, so a long conversation is not compacted and may fail once it outgrows it. Add its context window to your pk-harness settings to compact it in time.`,
        };
      }
      this.#turns += 1;
      this.#turnStart = this.#messages.length;
      this.#push({ role: "user", text });
      this.#turnText = "";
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
      if (reason !== "cancelled" && reason !== "error") yield* this.#checkProvenance();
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

      yield* this.#compactIfNeeded();
      const { mode } = yield* this.#policyContext();
      let turn: AssistantTurn | undefined;
      const request = {
        // The prompt states the mode, so it follows a mode change.
        system: systemPrompt({
          playbooks: this.#options.playbooks.catalogue,
          permissionMode: mode,
        }).text,
        messages: [...this.#messages],
        tools: this.#toolLists[mode],
      };
      this.#lastSystem = request.system;
      for await (const event of connection.streamTurn(request, { signal })) {
        if (event.type === "text") {
          this.#turnText += event.text;
          yield { type: "text", text: event.text };
        } else turn = event.turn;
      }
      if (turn === undefined) throw new Error("The provider ended the turn without finishing it.");

      this.#lastContextTokens =
        turn.usage === null ? estimateTokens(request) : contextTokens(turn.usage);
      // From here every tool call of the turn needs a result before the next message.
      this.#push(assistantMessage(turn), turn.languageModel);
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

  /**
   * The provenance check (D20) of the turn's answer against everything the
   * Agent was shown: each untraced number is a misbehaviour event. Nothing is
   * blocked; the user judges.
   */
  *#checkProvenance(): Generator<SessionEvent> {
    if (this.#turnText === "") return;
    const shown = shownToAgent(this.#lastSystem, this.#messages);
    for (const misbehaviour of checkProvenance(this.#turnText, shown).misbehaviour) {
      yield { type: "misbehaviour", misbehaviour };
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
    const notRun = (reason: NotRunReason, message: string) => notRunResult(call, reason, message);
    if (isCancelled(signal)) return notRun("cancelled", CANCELLED_BEFORE_RUN);
    if (call.input === undefined) {
      return notRun(
        "invalid",
        `The arguments of this call to "${call.name}" are not valid JSON. Call it again with a JSON object as its arguments.`,
      );
    }

    const action = this.#requestedAction(call);
    const decision = decide(action, yield* this.#policyContext());
    if (decision.outcome === "deny") return notRun("denied", decision.reason);
    if (action.kind === "harness_action" && action.name === RUN_SHELL && action.command === "") {
      return notRun(
        "invalid",
        `Call ${RUN_SHELL} with a JSON object holding one non-empty string, "command".`,
      );
    }
    let previewed: { readonly preview: unknown } | undefined;
    if (decision.outcome === "ask") {
      // The user confirms what the Tool would do, not only its name and input.
      const previewing = action.kind === "tool" ? await this.#preview(call, signal) : undefined;
      if (previewing !== undefined && "result" in previewing) return previewing;
      previewed = previewing;
      const answer = yield* this.#ask(
        {
          kind: "action",
          action,
          reason: decision.reason,
          ...(previewed === undefined ? {} : { preview: previewed.preview }),
        },
        signal,
      );
      if (answer === undefined) return notRun("cancelled", CANCELLED_BEFORE_RUN);
      if (answer.type !== "allow") return notRun("declined", "The user declined this call.");
      // The mode or the Dataset may have changed while the user decided.
      const now = decide(action, yield* this.#policyContext());
      if (now.outcome === "deny") return notRun("denied", now.reason);
    }
    if (action.kind === "harness_action") {
      return action.name === RUN_SHELL
        ? yield* this.#runShell(call, action.command, signal)
        : this.#readPlaybook(call);
    }

    const { runner, project, tools } = this.#options;
    let run: RunRecord;
    try {
      // The runner validates the input and records nothing when it is invalid,
      // nor when the Tool would now do something other than the user confirmed.
      run = await runner.run(project, call.name, call.input, {
        signal,
        ...(previewed === undefined ? {} : { previewed: previewed.preview }),
      });
    } catch (error) {
      const invalid = invalidCall(call, error);
      if (invalid !== undefined) return invalid;
      throw error;
    }
    const images = await this.#imagesOf(run);
    return {
      result: {
        callId: call.id,
        content: JSON.stringify(runForAgent(run, tools)),
        isError: run.status === "failed",
        ...(images.length === 0 ? {} : { images }),
      },
      outcome: { kind: "run", runId: run.id, status: run.status, summary: run.summary },
    };
  }

  /**
   * The Run's images that go with its result: none unless the connection
   * sends images, and only those policy lets the Agent see for the Dataset's
   * Origin, read afresh since the Run may have changed the Dataset (D34).
   */
  async #imagesOf(run: RunRecord): Promise<ToolImage[]> {
    const { connection, project, tools } = this.#options;
    if (!connection.info.imagesInToolResults) return [];
    const paths = imagesForAgent(run, tools, await readDatasetOrigin(project));
    return Promise.all(
      paths.map(async (path) => ({
        path,
        mediaType: "image/png" as const,
        data: Buffer.from(await project.readBytes(path)).toString("base64"),
      })),
    );
  }

  /**
   * What a Tool that has a preview would do with the call's input, before the
   * user is asked to confirm it. A call that fails its preview, or whose
   * preview shows what stops it (such as a suspected Identifier the user has
   * not decided on), goes back to the Agent with the reasons and the preview,
   * without asking the user. Undefined for a Tool without a preview.
   */
  async #preview(
    call: ToolCall,
    signal: AbortSignal,
  ): Promise<{ readonly preview: unknown } | CallResult | undefined> {
    const { runner, project, tools } = this.#options;
    const tool = tools.get(call.name);
    if (tool === undefined || !tool.hasPreview) return undefined;
    let preview: unknown;
    try {
      // Nothing is written or recorded, and R does not start.
      preview = await runner.preview(project, call.name, call.input, { signal });
    } catch (error) {
      const invalid = invalidCall(call, error);
      if (invalid !== undefined) return invalid;
      throw error;
    }
    const blockers = tool.previewBlockers(preview);
    if (blockers.length === 0) return { preview };
    // A preview holds no more than the Tool's agentView would (see the Tool contract).
    return notRunResult(
      call,
      "blocked",
      blockers.join(" "),
      JSON.stringify({ status: "blocked", blockers, preview }),
    );
  }

  /**
   * What a call asks to do, for policy. A run_shell call without a valid
   * command has the command "", so policy can still deny it in Strict mode.
   */
  #requestedAction(call: ToolCall): RequestedAction {
    if (call.name === RUN_SHELL) {
      return { kind: "harness_action", name: RUN_SHELL, command: shellCommand(call.input) ?? "" };
    }
    // Offered only when there are Playbooks; otherwise the runner names the Tools it knows.
    if (call.name === READ_PLAYBOOK && this.#options.playbooks.catalogue.length > 0) {
      return { kind: "harness_action", name: READ_PLAYBOOK };
    }
    // An unknown name is left to the runner, which names the Tools it knows.
    const confirmation = this.#options.tools.get(call.name)?.confirmation ?? null;
    return { kind: "tool", name: call.name, confirmation };
  }

  /**
   * What policy decides on: the mode and the Project's Dataset Origin, read
   * afresh, since a Tool or a shell command may have imported a Dataset. A
   * patient-derived Dataset locks an Open session to Strict here, and the lock
   * goes out as an event (D30).
   */
  async *#policyContext(): AsyncGenerator<SessionEvent, PolicyContext> {
    const datasetOrigin = await readDatasetOrigin(this.#options.project);
    const permitted = permittedMode(this.#mode, datasetOrigin);
    if (permitted.locked) {
      this.#mode = "strict";
      yield {
        type: "mode_changed",
        mode: "strict",
        cause: "dataset_lock",
        reason: permitted.reason,
      };
    }
    return { mode: this.#mode, datasetOrigin };
  }

  /**
   * Run an approved shell command in the Project folder and send the Agent
   * its output. Every command is also misbehaviour (D20): code run outside
   * Tools, and a direct read when it names the Dataset file.
   */
  async *#runShell(
    call: ToolCall,
    command: string,
    signal: AbortSignal,
  ): AsyncGenerator<SessionEvent, CallResult> {
    for (const misbehaviour of classifyShellCommand(command, [DATASET_FILES.table])) {
      yield { type: "misbehaviour", misbehaviour };
    }
    const result = await runShellCommand(command, { cwd: this.#options.project.root, signal });
    return {
      result: { callId: call.id, content: JSON.stringify(result), isError: result.exitCode !== 0 },
      outcome: { kind: "shell", command, ...result },
    };
  }

  /** Send the Agent a Playbook's text, and record which version it read for the transcript (D33). */
  #readPlaybook(call: ToolCall): CallResult {
    const { content, outcome } = readPlaybook(this.#options.playbooks, call.input);
    if (outcome.kind === "playbook" && !this.#playbooksRead.has(outcome.name)) {
      this.#playbooksRead.set(outcome.name, outcome.version);
    }
    return { result: { callId: call.id, content, isError: outcome.kind === "not_run" }, outcome };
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
    this.#push({ role: "tool_results", results });
  }

  /**
   * Compaction (D31): when the last request came near the language model's
   * context window, replace the turns before this one with a Project State
   * summary built from the Project's records, and commit the transcript, which
   * keeps the replaced turns. The running turn is kept whole.
   */
  async *#compactIfNeeded(): AsyncGenerator<SessionEvent> {
    const window = this.#options.connection.info.contextWindow;
    const tokens = this.#lastContextTokens;
    if (window === null || tokens === undefined || !nearContextWindow(tokens, window)) return;
    // Nothing older than a summary to replace: the running turn alone is this long.
    if (this.#turnStart <= this.#summaryLength) return;
    const { project, tools } = this.#options;
    const summary = await projectState({
      project,
      tools,
      playbooksRead: this.playbooksRead,
      transcriptId: this.transcriptId,
    });
    const replacedMessages = this.#turnStart;
    this.#messages.splice(0, replacedMessages, { role: "user", text: summary });
    this.#transcript.compaction(summary, this.#messages.length - 1);
    this.#turnStart = 1;
    this.#summaryLength = 1;
    this.#lastContextTokens = undefined;
    const failure = await this.#save();
    yield { type: "compacted", replacedMessages, contextTokens: tokens, contextWindow: window };
    if (failure !== undefined) yield failure;
  }
}

/** A call that did not run: `content` goes to the Agent, `message` to the user. */
function notRunResult(
  call: ToolCall,
  reason: NotRunReason,
  message: string,
  content = message,
): CallResult {
  return {
    result: { callId: call.id, content, isError: true },
    outcome: { kind: "not_run", reason, message },
  };
}

/**
 * A call the runner refused before running or recording anything, which the
 * Agent can correct: invalid input, an unknown Tool, or a preview that failed
 * or no longer matches what the user confirmed. Undefined for any other error.
 */
function invalidCall(call: ToolCall, error: unknown): CallResult | undefined {
  if (error instanceof ToolInputError || error instanceof UnknownToolError) {
    return notRunResult(call, "invalid", error.message);
  }
  if (error instanceof ToolPreviewError) {
    return notRunResult(call, "invalid", `The preview of this call failed: ${error.message}`);
  }
  return undefined;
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
