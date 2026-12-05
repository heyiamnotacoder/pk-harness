// What the benchmark commands share: their input and output, where the
// repository is, and how
// argument errors become a usage message and exit code 2.
import { fileURLToPath } from "node:url";

/** Where a command reads its working folder and environment and writes its output. */
export interface BenchmarkIo {
  readonly cwd: string;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Environment variables, for API keys; `process.env` in main.ts. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** The repository, five levels up from this file. */
export const REPOSITORY = fileURLToPath(new URL("../../../../../", import.meta.url));

/** The arguments are wrong: the command prints the message and its help. */
export class UsageError extends Error {}

/**
 * Runs a command and returns its exit code: 2 with the help after a
 * UsageError, 1 with the message after any other error.
 */
export async function exitCode(
  io: BenchmarkIo,
  help: string,
  command: () => Promise<number>,
): Promise<number> {
  try {
    return await command();
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`${error.message}\n\n${help}`);
      return 2;
    }
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

/** Runs `parse`, turning parseArgs' complaints about the arguments into usage errors. */
export function usage<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

export function wholeNumber(flag: string, value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new UsageError(`${flag} takes a whole number of 1 or more; got "${value}".`);
  }
  return n;
}
