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
 * process starts on first use (or at once, when warm), answers calls one at a
 * time, and is replaced after a crash, a timeout or a cancellation.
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
  /**
   * Keep R warm (D25), for a session that serves many calls, such as a chat:
   * R starts at once, in the background, with the engine's packages loaded,
   * and when a call stops it (a crash, a timeout or a cancellation) the next R
   * starts at once rather than on the next call. Default: false, for a
   * one-shot command, whose R starts on its first call.
   */
  readonly warm?: boolean;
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

const rscriptArgs = (expression: string) => ["--no-echo", "--no-restore", "-e", expression];
const DEFAULT_ARGS = rscriptArgs("pkharness::serve()");
/** A warm engine loads its packages before it says it is ready. */
const WARM_ARGS = rscriptArgs("pkharness::serve(warm = TRUE)");
const STDERR_KEPT = 4000;
/**
 * R runs in a process group of its own, stopped as a whole, except on
 * Windows, which has none and whose process tree is stopped instead. R then
 * does not get the terminal's Ctrl-C itself: the harness cancels its calls.
 */
const GROUP_KILL = process.platform !== "win32";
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
    const args = options.args ?? (options.warm === true ? WARM_ARGS : DEFAULT_ARGS);
    this.ready = new Promise<REngineVersions>((resolve, reject) => {
      this.#onReady = { resolve, reject };
    });
    this.#child = spawn(command, [...args], {
      env: withPkhRLibrary(options.env ?? process.env),
      stdio: ["pipe", "pipe", "pipe"],
      // In a process group of its own, so that stopping R stops the workers
      // it forks to fit Candidate Models in parallel (see #kill).
      detached: GROUP_KILL,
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

  /** Running but not yet ready: R is still starting or loading its packages. */
  get starting(): boolean {
    return !this.#exited && this.#onReady !== undefined;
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

  /**
   * Stop the process at once, with every process it started (the workers
   * that fit Candidate Models); a call in progress fails with `reason`.
   */
  kill(reason: Error): void {
    if (this.#exited) return;
    this.#fail(reason);
    const pid = this.#child.pid;
    const killR = () => this.#child.kill("SIGKILL");
    if (pid === undefined) return;
    if (!GROUP_KILL) {
      // Windows has no process groups: stop R's process tree, then make
      // sure of R itself.
      spawn("taskkill", ["/pid", String(pid), "/t", "/f"], { stdio: "ignore" })
        .on("error", killR)
        .on("exit", killR);
      return;
    }
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      killR(); // No group to stop: make sure of R itself.
    }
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
  readonly #warm: boolean;
  #engine: EngineProcess | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #nextId = 1;
  /** Set by close and cleared by the next call: a closed session starts no R by itself. */
  #closed = false;

  constructor(options: RSessionOptions) {
    this.#options = options;
    this.#warm = options.warm === true;
    if (this.#warm) this.#warmUp();
  }

  versions(): Promise<REngineVersions> {
    this.#closed = false;
    return this.#serialize(() => this.#start());
  }

  call(method: string, params: unknown, options: RCallOptions = {}): Promise<unknown> {
    this.#closed = false;
    return this.#serialize(async () => {
      const { signal } = options;
      if (signal?.aborted === true) {
        throw new RCancelledError(`The "${method}" call was cancelled.`);
      }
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
        engine.kill(new RCancelledError(`The "${method}" call was cancelled.`));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const response = await engine.send(this.#nextId++, method, params);
        if (response.error !== undefined) {
          throw new RMethodError(`R reported an error in "${method}": ${response.error.message}`);
        }
        return response.result ?? null;
      } catch (error) {
        // The call stopped a warm session's R: start the next one now, and say so.
        if (this.#warm && !engine.alive && !this.#closed && error instanceof Error) {
          this.#warmUp();
          throw restarting(error);
        }
        throw error;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    });
  }

  async close(): Promise<void> {
    this.#closed = true;
    // An R still starting (in the background, for a warm session) is not waited for.
    if (this.#engine?.starting === true) {
      this.#engine.kill(new REngineError("R was stopped while starting: the session closed."));
    }
    // Queued, so a call made after close is not stopped by it.
    await this.#serialize(async () => {
      const engine = this.#engine;
      this.#engine = undefined;
      await engine?.stop();
    });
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

  /**
   * Start R in the background, queued like a call, so a call made meanwhile
   * waits for it rather than starting another. A failure is left for the
   * next call to meet and report; R is not started again until then.
   */
  #warmUp(): void {
    this.#serialize(async () => {
      if (!this.#closed) await this.#start();
    }).catch(() => undefined);
  }

  /** R answers one call at a time, so calls queue behind each other. */
  #serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(operation, operation);
    this.#queue = result.catch(() => undefined);
    return result;
  }
}

/**
 * The error of a call that stopped R, saying that a new R is starting: the
 * first line, which a failed Run takes as its summary, gains the note.
 */
function restarting(error: Error): Error {
  const [first = "", ...rest] = error.message.split("\n");
  error.message = [
    `${first.replace(/\.$/, "")}; a new R is starting for the next call.`,
    ...rest,
  ].join("\n");
  return error;
}

/** Create a session with the pkharness R engine. R starts on the first call, or at once when warm. */
export function createRSession(options: RSessionOptions = {}): RSession {
  return new ChildRSession(options);
}
