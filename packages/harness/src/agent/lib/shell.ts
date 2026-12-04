// The run_shell harness action (D15): a shell command in the Project folder,
// in Open mode only and only after the user approves it. Not a Tool: it
// produces no Run, and its output goes back to the Agent as it is.
import { spawn } from "node:child_process";
import { z } from "zod";
import type { ToolDefinition } from "../../providers/index.ts";

export const RUN_SHELL = "run_shell";

/** How the Agent sees run_shell in its tool list. */
export const runShellDefinition: ToolDefinition = {
  name: RUN_SHELL,
  description:
    "Run a shell command in the Project folder, for what the Tools do not cover. The user sees each command and runs it only if they approve. Returns its exit code, standard output and standard error. Never use it to calculate pharmacokinetic results: those come from the Tools.",
  inputSchema: {
    type: "object",
    properties: { command: { type: "string", description: "The command, as typed into a shell." } },
    required: ["command"],
    additionalProperties: false,
  },
};

const shellInput = z.object({ command: z.string().trim().min(1) }).strict();

/** The command of a run_shell call, or `undefined` when its input is not `{ command }`. */
export function shellCommand(input: unknown): string | undefined {
  const parsed = shellInput.safeParse(input);
  return parsed.success ? parsed.data.command : undefined;
}

/** What a command did. `exitCode` is `null` when it was stopped by a signal, as on cancel. */
export interface ShellResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** The most of each output stream the Agent is sent: the end, where errors are. */
const OUTPUT_LIMIT = 10_000;

/**
 * Run `command` in a shell in `cwd`, with no input and without the API keys
 * and tokens in the environment. When the shell exits, or `signal` cancels it,
 * whatever it started in the background is killed too, so nothing an approved
 * command started outlives it. Resolves with what it wrote.
 */
export function runShellCommand(
  command: string,
  options: { readonly cwd: string; readonly signal: AbortSignal },
): Promise<ShellResult> {
  const { cwd, signal } = options;
  const posix = process.platform !== "win32";
  return new Promise((resolve, reject) => {
    // Its own process group on POSIX, so cancelling reaches the commands it starts.
    const child = spawn(command, {
      cwd,
      shell: true,
      detached: posix,
      stdio: "pipe",
      env: withoutSecrets(process.env),
    });
    child.stdin.end();
    const stdout = new OutputTail();
    const stderr = new OutputTail();
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout.add(chunk);
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr.add(chunk);
    });

    /** Stop reading: a process that left the group may hold the pipes open. */
    const stopReading = () => {
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const onAbort = () => {
      killTree(child.pid, posix);
      stopReading();
    };
    let grace: NodeJS.Timeout | undefined;
    child.on("error", (error) => {
      signal.removeEventListener("abort", onAbort);
      reject(error);
    });
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    child.on("exit", () => {
      // Stop what the command left running; their output already written is still read.
      killTree(child.pid, posix);
      grace = setTimeout(stopReading, EXIT_GRACE_MS);
    });
    child.on("close", (exitCode) => {
      signal.removeEventListener("abort", onAbort);
      clearTimeout(grace);
      resolve({ exitCode, stdout: stdout.text(), stderr: stderr.text() });
    });
  });
}

/** How long after the shell exits its output may still arrive. */
const EXIT_GRACE_MS = 2000;

/** Kill a shell and everything it started: its process group on POSIX, its process tree on Windows. */
function killTree(pid: number | undefined, posix: boolean): void {
  if (pid === undefined) return;
  try {
    if (posix) process.kill(-pid, "SIGKILL");
    else spawn("taskkill", ["/pid", String(pid), "/t", "/f"], { stdio: "ignore" });
  } catch {
    // Already gone.
  }
}

/** Names of environment variables that hold credentials, which a command's output could send to the provider. */
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i;

function withoutSecrets(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !SECRET_NAME.test(name)));
}

/** Keeps the last OUTPUT_LIMIT characters of a stream, and counts what it cut. */
class OutputTail {
  #text = "";
  #cut = 0;

  add(chunk: string): void {
    this.#text += chunk;
    if (this.#text.length > 2 * OUTPUT_LIMIT) this.#trim();
  }

  text(): string {
    this.#trim();
    return this.#cut === 0
      ? this.#text
      : `[… ${String(this.#cut)} characters cut …]\n${this.#text}`;
  }

  #trim(): void {
    const excess = this.#text.length - OUTPUT_LIMIT;
    if (excess <= 0) return;
    this.#cut += excess;
    this.#text = this.#text.slice(excess);
  }
}
