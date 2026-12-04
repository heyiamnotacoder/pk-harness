import type { ChatTerminal } from "../../chat/index.ts";

/** Where the CLI reads and writes; the real process in main.ts, a fake in tests. */
export interface CliIo {
  readonly cwd: string;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Ask a yes/no question. Absent when nobody can answer, such as when stdin is not a terminal. */
  confirm?(question: string): Promise<boolean>;
  /** The interactive terminal for the chat. Absent when stdin or stdout is not a terminal. */
  readonly terminal?: ChatTerminal;
}
