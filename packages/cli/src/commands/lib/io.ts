/** Where the CLI reads and writes; the real process in main.ts, a fake in tests. */
export interface CliIo {
  readonly cwd: string;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Ask a yes/no question. Absent when nobody can answer, such as when stdin is not a terminal. */
  confirm?(question: string): Promise<boolean>;
  /** Ask a question with a free answer. Absent when nobody can answer. */
  ask?(question: string): Promise<string>;
}
