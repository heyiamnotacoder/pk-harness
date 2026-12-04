import type { ChatTerminal } from "../../chat/index.ts";

/** Where the CLI reads and writes; the real process in main.ts, a fake in tests. */
export interface CliIo {
  readonly cwd: string;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Ask a yes/no question. Absent when nobody can answer, such as when stdin is not a terminal. */
  confirm?(question: string): Promise<boolean>;
  /** Ask a question with a free answer. Absent when nobody can answer. */
  ask?(question: string): Promise<string>;
  /** Ask for a secret such as an API key, without echoing it. Absent when there is no way to ask. */
  readSecret?(question: string): Promise<string>;
  /** Open a web page in the user's browser, if there is one. Best effort: the URL is also printed. */
  openBrowser?(url: string): void;
  /** The interactive terminal for the chat. Absent when stdin or stdout is not a terminal. */
  readonly terminal?: ChatTerminal;
}
