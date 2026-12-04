// What the chat shows, built from the session's events. Pure, so the view only
// renders it and the event stream stays the one source of truth.
import type {
  ApprovalRequest,
  SessionEvent,
  SessionUsage,
  ToolCallOutcome,
  TurnEndReason,
} from "@pkh/harness";

export type Entry =
  | { readonly kind: "user"; readonly id: number; readonly text: string }
  | { readonly kind: "agent"; readonly id: number; readonly text: string }
  | {
      readonly kind: "tool";
      readonly id: number;
      readonly callId: string;
      readonly name: string;
      readonly input: unknown;
      /** Absent while the call runs. */
      readonly outcome?: ToolCallOutcome;
    }
  | {
      readonly kind: "notice";
      readonly id: number;
      readonly tone: "info" | "warning" | "error";
      readonly text: string;
    };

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
  readonly nextId: number;
}

export type ChatAction =
  | { readonly type: "sent"; readonly text: string }
  | { readonly type: "answered" }
  | { readonly type: "event"; readonly event: SessionEvent }
  /** The turn failed outside its event stream. */
  | { readonly type: "failed"; readonly message: string };

export function initialState(usage: SessionUsage): ChatState {
  return { entries: [], settled: 0, running: false, approval: undefined, usage, nextId: 0 };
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
    case "turn_end": {
      const note = TURN_END_NOTES[event.reason];
      return endTurn(
        note === undefined ? state : append(state, { kind: "notice", tone: "info", text: note }),
      );
    }
  }
}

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
