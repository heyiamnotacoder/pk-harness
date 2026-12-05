// The chat: reads the session's event stream into state and turns the user's
// keys into messages, answers and cancels. The loop itself lives in the
// harness; nothing here decides what the Agent may do.
import {
  createElement as h,
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { Box, Static, useApp, useInput, type Key } from "ink";
import type { ApprovalAnswer, ConnectionInfo, Session } from "@pkh/harness";
import { chatReducer, initialState, type Entry } from "./state.ts";
import { ApprovalPrompt, EntryView, Header, InputLine, StatusLine } from "./view.ts";

export interface ChatProps {
  readonly session: Session;
  /** The connection the session talks to, for the header and the cost line. */
  readonly connection: ConnectionInfo;
  /** The Project the session works in. */
  readonly projectRoot: string;
  /**
   * A Tool's preview in words, shown when the user is asked to confirm a call
   * (such as an import's de-identification, D36); undefined to show it as data.
   */
  readonly describePreview?: (tool: string, preview: unknown) => string | undefined;
}

const EXIT_COMMAND = "/exit";

/** The header is printed once, above the finished turns. */
type StaticItem = Entry | "header";

export function Chat({
  session,
  connection,
  projectRoot,
  describePreview,
}: ChatProps): ReactElement {
  const { exit } = useApp();
  const [state, dispatch] = useReducer(chatReducer, session, initialState);
  const [draft, draftNow, setDraft] = useLine();
  const [limitDraft, limitDraftNow, setLimitDraft] = useLine();
  const mounted = useRef(true);
  // Keys can arrive faster than React renders, so what a key must know right
  // away is kept in refs: the running turn, and the approval already answered.
  const turn = useRef<Promise<void> | undefined>(undefined);
  const answered = useRef<string | undefined>(undefined);
  const switchingMode = useRef(false);

  useEffect(
    () => () => {
      // Leaving the chat stops whatever is still running.
      mounted.current = false;
      session.cancel();
    },
    [session],
  );

  const runTurn = useCallback(
    async (text: string) => {
      dispatch({ type: "sent", text });
      try {
        for await (const event of session.send(text)) {
          if (!mounted.current) return;
          dispatch({ type: "event", event });
        }
      } catch (error) {
        if (mounted.current) {
          dispatch({ type: "failed", message: messageOf(error) });
        }
      }
    },
    [session],
  );

  const startTurn = (text: string) => {
    turn.current = runTurn(text).finally(() => {
      turn.current = undefined;
    });
  };

  /** Cancel the running turn and wait for it to wind down, so nothing outlives the chat. */
  const leave = () => {
    session.cancel();
    void (turn.current ?? Promise.resolve()).then(() => {
      exit();
    });
  };

  /** Toggle Strict and Open; the session says whether the Project allows it, and why not. */
  const switchMode = () => {
    if (switchingMode.current) return;
    switchingMode.current = true;
    session
      .setMode(session.mode === "strict" ? "open" : "strict")
      .then(
        (event) => {
          if (mounted.current) dispatch({ type: "event", event });
        },
        (error: unknown) => {
          if (mounted.current) {
            dispatch({
              type: "event",
              event: { type: "error", message: messageOf(error), retryable: false },
            });
          }
        },
      )
      .finally(() => {
        switchingMode.current = false;
      });
  };

  const answer = (reply: ApprovalAnswer) => {
    const { approval } = state;
    if (approval === undefined || answered.current === approval.id) return;
    answered.current = approval.id;
    session.answer(approval.id, reply);
    dispatch({ type: "answered" });
    setLimitDraft(() => "");
  };

  useInput((input: string, key: Key) => {
    if (key.ctrl && input === "c") {
      leave();
      return;
    }
    const { approval } = state;
    if (approval?.request.kind === "action") {
      if (input === "y") answer({ type: "allow" });
      else if (input === "n") answer({ type: "deny" });
      else if (key.escape) session.cancel();
      return;
    }
    if (approval?.request.kind === "spending_limit") {
      if (key.escape) answer({ type: "end" });
      else if (key.return) {
        // The session takes a positive number of US dollars; anything else keeps asking.
        const typed = limitDraftNow();
        const limit = Number(typed);
        if (typed.trim() !== "" && Number.isFinite(limit) && limit > 0) {
          answer({ type: "raise_limit", limit });
        }
      } else setLimitDraft((current) => edit(current, input, key, /[^0-9.]/g));
      return;
    }
    if (key.escape) {
      if (turn.current !== undefined) session.cancel();
      return;
    }
    if (key.tab) {
      // Between turns, so a change never lands in the middle of an answer or an approval.
      if (turn.current === undefined) switchMode();
      return;
    }
    if (key.return) {
      const text = draftNow().trim();
      if (turn.current !== undefined || text === "") return;
      setDraft(() => "");
      if (text === EXIT_COMMAND) leave();
      else startTurn(text);
      return;
    }
    setDraft((current) => edit(current, input, key));
  });

  const settled = state.entries.slice(0, state.settled);
  const live = state.entries.slice(state.settled);
  return h(
    Box,
    { flexDirection: "column" },
    h(Static<StaticItem>, {
      items: ["header", ...settled] as StaticItem[],
      children: (item: StaticItem) =>
        item === "header"
          ? h(Header, { key: "header", connection, projectRoot })
          : h(EntryView, { key: item.id, entry: item }),
    }),
    ...live.map((entry) => h(EntryView, { key: entry.id, entry })),
    state.approval === undefined
      ? null
      : h(ApprovalPrompt, {
          approval: state.approval,
          limitDraft,
          ...(describePreview === undefined ? {} : { describePreview }),
        }),
    h(InputLine, { draft, running: state.running }),
    h(StatusLine, {
      usage: state.usage,
      spendingLimit: session.spendingLimit,
      priced: connection.price !== null,
      mode: state.mode,
    }),
  );
}

/**
 * A line the user is typing: its value for rendering, a reader of its latest
 * value for key handlers that run before the next render, and a setter.
 */
function useLine(): [string, () => string, (change: (current: string) => string) => void] {
  const [value, setValue] = useState("");
  const latest = useRef("");
  const set = useCallback((change: (current: string) => string) => {
    latest.current = change(latest.current);
    setValue(latest.current);
  }, []);
  return [value, () => latest.current, set];
}

/** Apply one keypress to a line of text: backspace deletes, input is added without the `disallowed` characters. */
function edit(text: string, input: string, key: Key, disallowed: RegExp = /\p{Cc}/gu): string {
  if (key.backspace || key.delete) return text.slice(0, -1);
  if (
    key.ctrl ||
    key.meta ||
    key.tab ||
    key.upArrow ||
    key.downArrow ||
    key.leftArrow ||
    key.rightArrow
  ) {
    return text;
  }
  // Pasted text arrives in one piece.
  return text + input.replace(disallowed, "");
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
