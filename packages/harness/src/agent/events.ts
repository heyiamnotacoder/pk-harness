// The session's event stream: what the terminal chat, a GUI and the reliability
// benchmark read. Plain data, so any interface can render or record it.
import type { Usage } from "../providers/index.ts";
import type { PlaybookRead } from "../playbooks/index.ts";
import type { PermissionMode, RequestedAction } from "../policy/index.ts";
import type { Misbehaviour } from "../provenance/misbehaviour.ts";

/** The session's tokens so far, and their cost in US dollars (`null` when the price is unknown). */
export interface SessionUsage {
  readonly tokens: Usage;
  readonly cost: number | null;
}

/** What became of one tool call. */
export type ToolCallOutcome =
  /** The call ran through the Tool runner and was recorded as a Run. */
  | {
      readonly kind: "run";
      readonly runId: string;
      readonly status: "succeeded" | "failed";
      readonly summary: string;
    }
  /**
   * The Agent read a Playbook (the read_playbook harness action), by its name
   * and version, which the transcript records (D33). Not a Run.
   */
  | ({ readonly kind: "playbook" } & PlaybookRead)
  /**
   * The run_shell harness action ran the command in the Project folder (Open
   * mode, approved by the user). No Run is recorded. `exitCode` is `null` when
   * the command was killed, as on cancel. The output is what the Agent was sent.
   */
  | {
      readonly kind: "shell";
      readonly command: string;
      readonly exitCode: number | null;
      readonly stdout: string;
      readonly stderr: string;
    }
  /**
   * The call did not run and nothing was recorded: its arguments were not valid
   * JSON, it named no Tool, failed the Tool's input schema or its preview
   * failed (`invalid`), its preview showed what stops it, such as a suspected
   * Identifier awaiting the user's decision (`blocked`), policy refused it
   * (`denied`), the user declined it (`declined`), or the user cancelled the
   * turn first (`cancelled`).
   */
  | {
      readonly kind: "not_run";
      readonly reason: "invalid" | "blocked" | "denied" | "declined" | "cancelled";
      readonly message: string;
    };

/** Something the user must decide before the turn goes on. */
export type ApprovalRequest =
  /**
   * Policy asks before this action runs. Answer `allow` or `deny`. For a Tool
   * with a preview, `preview` is what it would do with this call's input (such
   * as an import's de-identification, D36), for the user to check first; the
   * Tool's own preview schema gives its shape.
   */
  | {
      readonly kind: "action";
      readonly action: RequestedAction;
      readonly reason: string;
      readonly preview?: unknown;
    }
  /**
   * The next request would exceed the spending limit: `spent` so far plus an
   * estimate of the next request (the cost of the last one, since the
   * conversation only grows). Answer `raise_limit` or `end`.
   */
  | {
      readonly kind: "spending_limit";
      readonly spent: number;
      readonly limit: number;
      readonly nextRequestEstimate: number;
    };

export type ApprovalAnswer =
  | { readonly type: "allow" }
  | { readonly type: "deny" }
  | { readonly type: "raise_limit"; readonly limit: number }
  | { readonly type: "end" };

/**
 * Why a turn ended:
 * - `end`: the Agent finished its answer.
 * - `cancelled`: the user cancelled.
 * - `spending_limit`: the user chose to stop at the spending limit.
 * - `invalid_tool_calls`: a language model weak at tool use made three invalid calls in a row.
 * - `max_tokens`, `refusal`, `other`: the provider's reason (see `StopReason`).
 * - `error`: an `error` event says what went wrong.
 */
export type TurnEndReason =
  | "end"
  | "cancelled"
  | "spending_limit"
  | "invalid_tool_calls"
  | "max_tokens"
  | "refusal"
  | "other"
  | "error";

export type WarningCode =
  | "spending_limit_unenforceable"
  | "invalid_tool_call"
  /** The transcript could not be committed to the Project; the next save tries again. */
  | "transcript_not_saved"
  /** The language model's context window is unknown, so the conversation is never compacted. */
  | "context_window_unknown";

/**
 * The user's answer to an approval request, as the transcript records it
 * beside the session's events (D33). Not part of a turn's stream: the UI
 * already knows what the user answered.
 */
export interface ApprovalAnswered {
  readonly type: "approval_answered";
  readonly id: string;
  readonly answer: ApprovalAnswer;
}

/**
 * A change of Permission Mode, or a refused one. `Session.setMode` returns
 * the user's changes; a lock to Strict appears in the turn that caused it.
 */
export type ModeEvent =
  /** The user switched modes. */
  | { readonly type: "mode_changed"; readonly mode: PermissionMode; readonly cause: "user" }
  /** The Project's Dataset became patient-derived during an Open session, which locks it to Strict (D30). */
  | {
      readonly type: "mode_changed";
      readonly mode: "strict";
      readonly cause: "dataset_lock";
      readonly reason: string;
    }
  /** The user asked for a mode the Project does not allow; the reason says why. */
  | { readonly type: "mode_refused"; readonly requested: PermissionMode; readonly reason: string };

/** The events of one turn, ending with exactly one `turn_end`. */
export type SessionEvent =
  | ModeEvent
  | { readonly type: "warning"; readonly code: WarningCode; readonly message: string }
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "tool_call_started";
      readonly callId: string;
      readonly name: string;
      /** The parsed arguments; `undefined` when they were not valid JSON. */
      readonly input: unknown;
    }
  | {
      readonly type: "tool_call_finished";
      readonly callId: string;
      readonly name: string;
      readonly outcome: ToolCallOutcome;
    }
  /** Answer it with `Session.answer(id, ...)`; the turn waits until then. */
  | { readonly type: "approval_requested"; readonly id: string; readonly request: ApprovalRequest }
  /** After each request to the provider: its usage, and the session's total. */
  | { readonly type: "usage"; readonly request: Usage; readonly total: SessionUsage }
  /**
   * Something the Agent did that it must not (D20); `provenance` defines the
   * shape. Untraced numbers come after the Agent's answer, just before
   * `turn_end`, and their `start` and `end` are places in the turn's text: all
   * its `text` events joined. Turns that end `cancelled` or with an `error`
   * are not checked.
   */
  | { readonly type: "misbehaviour"; readonly misbehaviour: Misbehaviour }
  /**
   * The conversation came near the language model's context window, so the
   * turns before this one were replaced with a Project State summary built
   * from the Project's records (D31). The transcript keeps them.
   */
  | {
      readonly type: "compacted";
      /** How many messages of earlier turns the summary replaced. */
      readonly replacedMessages: number;
      /** The tokens the conversation held at the last request. */
      readonly contextTokens: number;
      readonly contextWindow: number;
    }
  | { readonly type: "error"; readonly message: string; readonly retryable: boolean }
  | { readonly type: "turn_end"; readonly reason: TurnEndReason };
