import { createElement } from "react";
import { render } from "ink";
import { Chat, type ChatProps } from "./chat.ts";

/** The interactive terminal the chat runs in. */
export interface ChatTerminal {
  readonly stdin: NodeJS.ReadStream;
  readonly stdout: NodeJS.WriteStream;
}

/** Open the chat in the terminal and wait until the user leaves it. */
export async function runChat(props: ChatProps, terminal: ChatTerminal): Promise<void> {
  const instance = render(createElement(Chat, props), {
    stdin: terminal.stdin,
    stdout: terminal.stdout,
    // The chat handles Ctrl+C itself, so leaving also cancels a running turn.
    exitOnCtrlC: false,
    // The caller hands over a terminal only when someone is at it, even in CI.
    interactive: true,
  });
  await instance.waitUntilExit();
}
