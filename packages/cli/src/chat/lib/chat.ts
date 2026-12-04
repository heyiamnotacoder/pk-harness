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
}

const EXIT_COMMAND = "/exit";

/** The header is printed once, above the finished turns. */
type StaticItem = Entry | "header";

export function Chat({ session, connection, projectRoot }: ChatProps): ReactElement {
  const { exit } = useApp();
  const [state, dispatch] = useReducer(chatReducer, session.usage, initialState);
  const [draft, setDraft] = useState("");
  const [limitDraft, setLimitDraft] = useState("");
  const mounted = useRef(true);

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
          dispatch({
            type: "failed",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
    },
    [session],
  );

  const answer = (reply: ApprovalAnswer) => {
    const { approval } = state;
    if (approval === undefined) return;
    try {
      session.answer(approval.id, reply);
      dispatch({ type: "answered" });
      setLimitDraft("");
    } catch {
      // Not an answer the session takes, such as a limit of 0: keep asking.
    }
  };

  useInput((input: string, key: Key) => {
    if (key.ctrl && input === "c") {
      exit();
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
        const limit = Number(limitDraft);
        if (limitDraft.trim() !== "" && Number.isFinite(limit) && limit > 0) {
          answer({ type: "raise_limit", limit });
        }
      } else setLimitDraft((current) => edit(current, input, key, /[^0-9.]/g));
      return;
    }
    if (key.escape) {
      if (state.running) session.cancel();
      return;
    }
    if (key.return) {
      const text = draft.trim();
      if (state.running || text === "") return;
      setDraft("");
      if (text === EXIT_COMMAND) exit();
      else void runTurn(text);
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
      : h(ApprovalPrompt, { approval: state.approval, limitDraft }),
    h(InputLine, { draft, running: state.running }),
    h(StatusLine, {
      usage: state.usage,
      spendingLimit: session.spendingLimit,
      priced: connection.price !== null,
    }),
  );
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
