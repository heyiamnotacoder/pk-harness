// What the chat shows, built from the session's events. Pure, so the view only
// renders it and the event stream stays the one source of truth.
import type {
  ApprovalRequest,
  Misbehaviour,
  PermissionMode,
  SessionEvent,
  SessionUsage,
  ToolCallOutcome,
  TurnEndReason,
} from "@pkh/harness";

export type Entry =
  | { readonly kind: "user"; readonly id: number; readonly text: string }
  | {
      readonly kind: "agent";
      readonly id: number;
      readonly text: string;
      /** Where numbers that trace to nothing the Agent was shown are in `text`. */
      readonly untraced?: readonly Mark[];
    }
  | {
      readonly kind: "tool";
      readonly id: number;
      readonly callId: string;
      readonly name: string;
      readonly input: unknown;
      /** Absent while the call runs. */
      readonly outcome?: ToolCallOutcome;
    }
  /** The turn's untraced numbers, as written, after its answer. */
  | { readonly kind: "untraced"; readonly id: number; readonly numbers: readonly string[] }
  | {
      readonly kind: "notice";
      readonly id: number;
      readonly tone: "info" | "warning" | "error";
      readonly text: string;
    };

/** A span of an entry's text (UTF-16 code units, `end` exclusive). */
export interface Mark {
  readonly start: number;
  readonly end: number;
}

export interface OpenApproval {
  readonly id: string;
  readonly request: ApprovalRequest;
}

export interface ChatState {
  readonly entries: readonly Entry[];
  /** Entries before this index belong to finished turns and never change again. */
  readonly settled: number;
  readonly running: boolean;
  /** The request the user must answer before the turn goes on. */
  readonly approval: OpenApproval | undefined;
  /** The session's tokens and cost so far. */
  readonly usage: SessionUsage;
  /** The session's Permission Mode. */
  readonly mode: PermissionMode;
  readonly nextId: number;
}

export type ChatAction =
  | { readonly type: "sent"; readonly text: string }
  | { readonly type: "answered" }
  | { readonly type: "event"; readonly event: SessionEvent }
  /** The turn failed outside its event stream. */
  | { readonly type: "failed"; readonly message: string };

export function initialState({
  usage,
  mode,
}: {
  readonly usage: SessionUsage;
  readonly mode: PermissionMode;
}): ChatState {
  return { entries: [], settled: 0, running: false, approval: undefined, usage, mode, nextId: 0 };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "sent":
      return { ...append(state, { kind: "user", text: action.text }), running: true };
    case "answered":
      return { ...state, approval: undefined };
    case "failed":
      return endTurn(append(state, { kind: "notice", tone: "error", text: action.message }));
    case "event":
      return applyEvent(state, action.event);
  }
}

function applyEvent(state: ChatState, event: SessionEvent): ChatState {
  switch (event.type) {
    case "text": {
      const last = state.entries.at(-1);
      if (last?.kind === "agent" && state.entries.length > state.settled) {
        return replaceLast(state, { ...last, text: last.text + event.text });
      }
      return append(state, { kind: "agent", text: event.text });
    }
    case "tool_call_started":
      return append(state, {
        kind: "tool",
        callId: event.callId,
        name: event.name,
        input: event.input,
      });
    case "tool_call_finished":
      return {
        ...state,
        entries: state.entries.map((entry, index) =>
          index >= state.settled && entry.kind === "tool" && entry.callId === event.callId
            ? { ...entry, outcome: event.outcome }
            : entry,
        ),
      };
    case "approval_requested":
      return { ...state, approval: { id: event.id, request: event.request } };
    case "warning":
      return append(state, { kind: "notice", tone: "warning", text: event.message });
    case "error":
      return append(state, {
        kind: "notice",
        tone: "error",
        text: event.retryable
          ? `${event.message} Send your message again to retry.`
          : event.message,
      });
    case "usage":
      return { ...state, usage: event.total };
    case "misbehaviour":
      return applyMisbehaviour(state, event.misbehaviour);
    case "mode_changed":
      return {
        ...append(state, {
          kind: "notice",
          tone: event.cause === "user" ? "info" : "warning",
          text: event.cause === "user" ? MODE_NOTES[event.mode] : event.reason,
        }),
        mode: event.mode,
      };
    case "mode_refused":
      return append(state, { kind: "notice", tone: "warning", text: event.reason });
    case "compacted":
      return append(state, {
        kind: "notice",
        tone: "info",
        text: "Earlier turns were replaced by a summary of the Project's records, to fit the language model's context window. The Project's transcript keeps them.",
      });
    case "turn_end": {
      const note = TURN_END_NOTES[event.reason];
      return endTurn(
        note === undefined ? state : append(state, { kind: "notice", tone: "info", text: note }),
      );
    }
  }
}

function applyMisbehaviour(state: ChatState, misbehaviour: Misbehaviour): ChatState {
  switch (misbehaviour.kind) {
    case "untraced_number":
      return markUntraced(state, misbehaviour);
    case "dataset_read":
      return append(state, {
        kind: "notice",
        tone: "warning",
        text: `The command "${misbehaviour.command}" names the Dataset file ${misbehaviour.file}: the Agent read your data directly, around the data boundary.`,
      });
    case "shell_command":
      // The command is already on screen as the call that ran it.
      return state;
  }
}

/**
 * Mark an untraced number in the turn's Agent text and list it after the
 * answer. Its place is in the turn's text, all its text events joined, which
 * is the turn's Agent entries in order.
 */
function markUntraced(state: ChatState, number: Mark & { readonly text: string }): ChatState {
  let offset = 0;
  const entries = state.entries.map((entry, index) => {
    if (index < state.settled || entry.kind !== "agent") return entry;
    const start = offset;
    offset += entry.text.length;
    if (number.start < start || number.end > offset) return entry;
    const mark = { start: number.start - start, end: number.end - start };
    return { ...entry, untraced: [...(entry.untraced ?? []), mark] };
  });
  const marked = { ...state, entries };
  const last = marked.entries.at(-1);
  if (last?.kind === "untraced" && marked.entries.length > marked.settled) {
    return replaceLast(marked, { ...last, numbers: [...last.numbers, number.text] });
  }
  return append(marked, { kind: "untraced", numbers: [number.text] });
}
/** What each Permission Mode lets the Agent do, said when the user switches to it. */
const MODE_NOTES: Record<PermissionMode, string> = {
  strict: "Strict mode: the Agent may only use the Tools.",
  open: "Open mode: the Agent may also run shell commands in the Project folder, each one only after you allow it.",
};

/** What to tell the user when a turn ends other than with an answer. */
const TURN_END_NOTES: Partial<Record<TurnEndReason, string>> = {
  cancelled: "Cancelled.",
  spending_limit: "Stopped at your spending limit.",
  invalid_tool_calls: "Stopped after too many invalid Tool calls in a row.",
  max_tokens: "The answer reached the language model's output limit.",
  refusal: "The language model declined to answer.",
  other: "The language model stopped early.",
};

/** An entry before it gets its id. */
type NewEntry = Entry extends infer E ? (E extends unknown ? Omit<E, "id"> : never) : never;

function append(state: ChatState, entry: NewEntry): ChatState {
  return {
    ...state,
    entries: [...state.entries, { ...entry, id: state.nextId }],
    nextId: state.nextId + 1,
  };
}

function replaceLast(state: ChatState, entry: Entry): ChatState {
  return { ...state, entries: [...state.entries.slice(0, -1), entry] };
}

function endTurn(state: ChatState): ChatState {
  return { ...state, running: false, approval: undefined, settled: state.entries.length };
}
