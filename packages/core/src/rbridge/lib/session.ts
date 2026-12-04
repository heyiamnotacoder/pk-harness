import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { z } from "zod";
import { withPkhRLibrary } from "./library.ts";

/** R and R package versions, as the engine reports them when it starts. */
export interface REngineVersions {
  readonly version: string;
  readonly packages: Readonly<Record<string, string>>;
}

export interface RCallOptions {
  /** Overrides the session's call timeout for this call. */
  readonly timeoutMs?: number;
  /** Cancels the call; the R process is stopped and restarted on the next call. */
  readonly signal?: AbortSignal;
}

/**
 * A connection to the pkharness R engine running as a child process. The
 * process starts on first use, answers calls one at a time, and is replaced
 * after a crash, a timeout or a cancellation.
 */
export interface RSession {
  versions(): Promise<REngineVersions>;
  call(method: string, params: unknown, options?: RCallOptions): Promise<unknown>;
  /** Stop the R process. The session starts a new one if called again. */
  close(): Promise<void>;
}

export interface RSessionOptions {
  /** The program to start. Default: "Rscript". */
  readonly command?: string;
  /** Its arguments. Default: runs pkharness::serve(). */
  readonly args?: readonly string[];
  /** R's environment. Default: this process's. pk-harness's own R library is always added. */
  readonly env?: NodeJS.ProcessEnv;
  /** How long R may take to start and load its packages. Default: 60 s. */
  readonly startupTimeoutMs?: number;
  /** How long one call may take. Default: 120 s. */
  readonly callTimeoutMs?: number;
}

/** Something went wrong talking to R. */
export class RBridgeError extends Error {
  override readonly name: string = "RBridgeError";
}

/** R is not installed or not on PATH. */
export class RNotFoundError extends RBridgeError {
  override readonly name = "RNotFoundError";
}

/** R started but the engine failed to start, or the process stopped unexpectedly. */
export class REngineError extends RBridgeError {
  override readonly name = "REngineError";
}

/** A call took longer than its timeout. */
export class RTimeoutError extends RBridgeError {
  override readonly name = "RTimeoutError";
}

/** The call was cancelled through its AbortSignal. */
export class RCancelledError extends RBridgeError {
  override readonly name = "RCancelledError";
}

/** The engine ran the method and reported an error. */
export class RMethodError extends RBridgeError {
  override readonly name = "RMethodError";
}

const DEFAULT_ARGS = ["--no-echo", "--no-restore", "-e", "pkharness::serve()"];
const STDERR_KEPT = 4000;
const DOCTOR_HINT = "Run `pkh doctor` to check your R setup.";

/** A line from the engine: the start-up greeting, or the answer to a call. */
const responseSchema = z.union([
  z.object({ ready: z.object({ r: z.string(), packages: z.record(z.string(), z.string()) }) }),
  z.object({
    id: z.number(),
    result: z.unknown().optional(),
    error: z.object({ message: z.string() }).optional(),
  }),
]);
type Response = z.output<typeof responseSchema>;
type Answer = Exclude<Response, { ready: unknown }>;

interface Pending {
  readonly id: number;
  resolve(answer: Answer): void;
  reject(error: Error): void;
}

/** One running R process. */
class EngineProcess {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly ready: Promise<REngineVersions>;
  #stderr = "";
  #pending: Pending | undefined;
  #exited = false;
  #onReady: { resolve(v: REngineVersions): void; reject(e: Error): void } | undefined;

  constructor(options: RSessionOptions) {
    const command = options.command ?? "Rscript";
    this.ready = new Promise<REngineVersions>((resolve, reject) => {
      this.#onReady = { resolve, reject };
    });
    this.#child = spawn(command, [...(options.args ?? DEFAULT_ARGS)], {
      env: withPkhRLibrary(options.env ?? process.env),
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.#child.stderr.setEncoding("utf8");
    this.#child.stderr.on("data", (chunk: string) => {
      this.#stderr = (this.#stderr + chunk).slice(-STDERR_KEPT);
    });
    this.#child.stdin.on("error", () => undefined);
    createInterface({ input: this.#child.stdout }).on("line", (line) => {
      this.#receive(line);
    });
    this.#child.on("error", (error: NodeJS.ErrnoException) => {
      this.#fail(
        error.code === "ENOENT"
          ? new RNotFoundError(
              `R was not found: could not run "${command}". Install R (https://cran.r-project.org) and make sure Rscript is on your PATH. ${DOCTOR_HINT}`,
            )
          : new REngineError(`Could not start R: ${error.message}. ${DOCTOR_HINT}`),
      );
    });
    this.#child.on("exit", (code, signal) => {
      const how = signal === null ? `exit code ${String(code)}` : `signal ${signal}`;
      const lastWords = this.#stderr.trim();
      const detail = lastWords === "" ? "" : `\nR said:\n${lastWords}`;
      this.#fail(
        this.#onReady === undefined
          ? new REngineError(`R stopped unexpectedly (${how}).${detail}`)
          : new REngineError(
              `The pkharness R engine failed to start (${how}).${detail}\n${DOCTOR_HINT}`,
            ),
      );
    });
  }

  get alive(): boolean {
    return !this.#exited;
  }

  send(id: number, method: string, params: unknown): Promise<Answer> {
    return new Promise<Answer>((resolve, reject) => {
      if (this.#exited) {
        reject(new REngineError("R is not running."));
        return;
      }
      this.#pending = { id, resolve, reject };
      this.#child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  }

  /** Stop the process at once; a call in progress fails with `reason`. */
  kill(reason: Error): void {
    if (this.#exited) return;
    this.#fail(reason);
    this.#child.kill("SIGKILL");
  }

  async stop(): Promise<void> {
    if (this.#exited) return;
    const exited = new Promise<void>((resolve) =>
      this.#child.once("exit", () => {
        resolve();
      }),
    );
    this.#child.stdin.end();
    const timer = setTimeout(() => {
      this.kill(new REngineError("R did not stop when asked."));
    }, 2000);
    await exited;
    clearTimeout(timer);
  }

  #receive(line: string): void {
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      return; // Stray output: the engine diverts prints to stderr, but be tolerant.
    }
    const parsed = responseSchema.safeParse(json);
    if (!parsed.success) return;
    const message = parsed.data;
    if ("ready" in message) {
      this.#onReady?.resolve({ version: message.ready.r, packages: message.ready.packages });
      this.#onReady = undefined;
      return;
    }
    const pending = this.#pending;
    if (pending !== undefined && message.id === pending.id) {
      this.#pending = undefined;
      pending.resolve(message);
    }
  }

  #fail(error: Error): void {
    this.#exited = true;
    this.#onReady?.reject(error);
    this.#onReady = undefined;
    this.#pending?.reject(error);
    this.#pending = undefined;
  }
}

class ChildRSession implements RSession {
  readonly #options: RSessionOptions;
  #engine: EngineProcess | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #nextId = 1;

  constructor(options: RSessionOptions) {
    this.#options = options;
  }

  versions(): Promise<REngineVersions> {
    return this.#serialize(() => this.#start());
  }

  call(method: string, params: unknown, options: RCallOptions = {}): Promise<unknown> {
    return this.#serialize(async () => {
      const { signal } = options;
      const cancelled = () => new RCancelledError(`The "${method}" call was cancelled.`);
      if (signal?.aborted === true) throw cancelled();
      await this.#start();
      const engine = this.#engine;
      if (engine === undefined) throw new REngineError("R is not running.");
      const timeoutMs = options.timeoutMs ?? this.#options.callTimeoutMs ?? 120_000;
      const timer = setTimeout(() => {
        engine.kill(
          new RTimeoutError(
            `R took longer than ${String(timeoutMs / 1000)} s on "${method}" and was stopped.`,
          ),
        );
      }, timeoutMs);
      const onAbort = () => {
        engine.kill(cancelled());
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const response = await engine.send(this.#nextId++, method, params);
        if (response.error !== undefined) {
          throw new RMethodError(`R reported an error in "${method}": ${response.error.message}`);
        }
        return response.result ?? null;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    });
  }

  async close(): Promise<void> {
    await this.#queue.catch(() => undefined);
    const engine = this.#engine;
    this.#engine = undefined;
    await engine?.stop();
  }

  async #start(): Promise<REngineVersions> {
    if (this.#engine?.alive !== true) {
      this.#engine = new EngineProcess(this.#options);
    }
    const engine = this.#engine;
    const startupMs = this.#options.startupTimeoutMs ?? 60_000;
    const timer = setTimeout(() => {
      engine.kill(
        new RTimeoutError(`R did not start within ${String(startupMs / 1000)} s. ${DOCTOR_HINT}`),
      );
    }, startupMs);
    try {
      return await engine.ready;
    } finally {
      clearTimeout(timer);
    }
  }

  /** R answers one call at a time, so calls queue behind each other. */
  #serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(operation, operation);
    this.#queue = result.catch(() => undefined);
    return result;
  }
}

/** Create a session with the pkharness R engine. R starts on the first call. */
export function createRSession(options: RSessionOptions = {}): RSession {
  return new ChildRSession(options);
}
