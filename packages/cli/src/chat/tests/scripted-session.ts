// A Session that plays scripted turns, so the chat can be tested without a
// provider or the agent loop. Each turn is an async generator that may wait for
// the user's answer or for a cancel, as the real loop does.
import type {
  ApprovalAnswer,
  ConnectionInfo,
  ModeEvent,
  PermissionMode,
  PlaybookRead,
  Session,
  SessionEvent,
  SessionUsage,
} from "@pkh/harness";

export type ScriptedTurn = (session: ScriptedSession) => AsyncGenerator<SessionEvent>;

/** A turn that plays fixed events. */
export function play(events: readonly SessionEvent[]): ScriptedTurn {
  return async function* () {
    for (const event of events) {
      await Promise.resolve();
      yield event;
    }
  };
}

export const NO_USAGE: SessionUsage = {
  tokens: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  cost: 0,
};

export const INFO: ConnectionInfo = {
  provider: "anthropic",
  service: "anthropic",
  languageModel: "claude-opus-5-5",
  toolUse: "strong",
  credential: "api_key",
  price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  contextWindow: 1_000_000,
};

export class ScriptedSession implements Session {
  readonly sent: string[] = [];
  readonly answers: { readonly id: string; readonly answer: ApprovalAnswer }[] = [];
  cancels = 0;
  usage: SessionUsage = NO_USAGE;
  spendingLimit: number | undefined;
  readonly systemPromptVersion = "0.0.0-scripted";
  readonly playbooksRead: readonly PlaybookRead[] = [];
  readonly transcriptId = "20261205-110000-abcd";
  closed = false;
  mode: PermissionMode = "strict";
  /** When set, the Project is locked to Strict mode for this reason. */
  lockReason: string | undefined;
  readonly #turns: ScriptedTurn[];
  readonly #waiting = new Set<() => void>();

  constructor(turns: readonly ScriptedTurn[], spendingLimit?: number) {
    this.#turns = [...turns];
    this.spendingLimit = spendingLimit;
  }

  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }

  send(text: string): AsyncIterable<SessionEvent> {
    this.sent.push(text);
    const turn = this.#turns.shift();
    if (turn === undefined) throw new Error(`The script has no turn for "${text}".`);
    return turn(this);
  }

  answer(id: string, answer: ApprovalAnswer): void {
    this.answers.push({ id, answer });
    this.#wake();
  }

  setMode(mode: PermissionMode): Promise<ModeEvent> {
    if (mode === "open" && this.lockReason !== undefined) {
      return Promise.resolve({ type: "mode_refused", requested: mode, reason: this.lockReason });
    }
    this.mode = mode;
    return Promise.resolve({ type: "mode_changed", mode, cause: "user" });
  }

  cancel(): void {
    this.cancels += 1;
    this.#wake();
  }

  /** Resolves at the next answer or cancel. */
  next(): Promise<void> {
    return new Promise((resolve) => this.#waiting.add(resolve));
  }

  #wake(): void {
    for (const resolve of this.#waiting) resolve();
    this.#waiting.clear();
  }
}
