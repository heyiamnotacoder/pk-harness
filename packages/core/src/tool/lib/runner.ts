import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Project, ProjectReader, RunDraft, RunRecord } from "../../project/index.ts";
import type { RCallOptions, REngineVersions, RSession } from "../../rbridge/index.ts";
import { compareOutcomes, type RunDifference } from "./compare.ts";
import type { PreparedCall, Tool, ToolContext, ToolResult } from "./contract.ts";
import type { ToolRegistry } from "./registry.ts";

export interface ToolRunnerOptions {
  readonly tools: ToolRegistry;
  /** The pk-harness version recorded in every Run. */
  readonly pkhVersion: string;
  /** Creates the R session: when a Tool first calls R, or with the runner when `startR` is "now". */
  readonly rSession: () => RSession;
  /**
   * "now" creates the R session with the runner, for a warm session, which
   * starts R as it is created (D25). Default: "on-first-use".
   */
  readonly startR?: "now" | "on-first-use";
  /** The Published Model library folder Tools read; default: the one shipped with pk-harness. */
  readonly library?: string;
}

export interface RunOptions {
  readonly signal?: AbortSignal;
}

/** Options of `ToolRunner.run`. */
export interface RunToolOptions extends RunOptions {
  /**
   * The preview the user confirmed, from `preview` with the same input. The
   * Tool is previewed again just before it runs, and runs only if that is
   * unchanged (for example, the file an import reads), so the Run does what
   * the user saw (D36).
   */
  readonly previewed?: unknown;
}

/**
 * Runs Tools inside Projects. Every way in (the `pkh` commands, the Agent and
 * the MCP adapter) goes through it, so every path produces the same Runs.
 */
export interface ToolRunner {
  /**
   * Validate the input, execute the Tool, write its files and record the Run
   * as one commit, with the standalone R script that reproduces it when the
   * Tool used R. Throws ToolInputError for invalid input (nothing is
   * recorded). A Tool that fails is recorded as a failed Run with its error,
   * and nothing else in the Project changes. With `previewed`, throws
   * ToolPreviewError, recording nothing, when the Tool would now do something
   * other than that preview shows.
   */
  run(
    project: Project,
    toolName: string,
    input: unknown,
    options?: RunToolOptions,
  ): Promise<RunRecord>;
  /**
   * Execute a recorded Run's Tool again with the Run's recorded input, on the
   * Project as it was just before the Run, and compare everything it
   * produces (status, summary, output or error, Dataset fingerprint, files)
   * with the record, exactly. Records nothing and changes nothing, and writes
   * no standalone script: a Run that failed only because its script could not
   * be written reruns as a difference. Throws RerunError when the Run cannot
   * be rerun.
   */
  rerun(project: Project, runId: string, options?: RunOptions): Promise<RerunReport>;
  /**
   * Validate the input and show what the Tool would do, without running it:
   * nothing is written, nothing recorded and R is not started. Throws
   * ToolInputError for invalid input, and ToolPreviewError when the Tool has
   * no preview or its preview fails.
   */
  preview(
    project: Project,
    toolName: string,
    input: unknown,
    options?: RunOptions,
  ): Promise<unknown>;
  /** Stop the R session, if one was started. */
  close(): Promise<void>;
}

/** How a rerun compares with the Run it repeats. */
export interface RerunReport {
  readonly run: RunRecord;
  /** True when the rerun produced exactly what the Run recorded. */
  readonly matches: boolean;
  /** Every place the rerun differs from the record; empty when it matches. */
  readonly differences: readonly RunDifference[];
  /** Software now different from what the Run recorded, which may explain differences. */
  readonly versionChanges: readonly VersionChange[];
}

/** A piece of software whose version differs between a Run and its rerun. */
export interface VersionChange {
  /** "pk-harness", "R", an R package's name, or "the <name> Tool". */
  readonly software: string;
  /** Null when the Run did not use it. */
  readonly recorded: string | null;
  /** Null when the rerun did not use it. */
  readonly now: string | null;
}

/** The Run cannot be rerun; the message says why. */
export class RerunError extends Error {
  override readonly name = "RerunError";
}

export class UnknownToolError extends Error {
  override readonly name = "UnknownToolError";
}

/** A Tool could not show a preview; the message says why. */
export class ToolPreviewError extends Error {
  override readonly name = "ToolPreviewError";
}

/** An R call a Tool made, kept to write the Run's standalone script. */
interface RCall {
  readonly method: string;
  /** The params as the JSON text sent to R, so the script parses exactly what R received. */
  readonly params: string;
}

/** How a Tool's execution ended. */
type Outcome =
  | { readonly status: "succeeded"; readonly result: ToolResult<unknown> }
  | { readonly status: "failed"; readonly message: string };

/** What one attempt at a prepared call produced, before anything is recorded. */
interface Attempt {
  readonly outcome: Outcome;
  /** The R calls the Tool made, in order, whether or not it succeeded. */
  readonly rCalls: readonly RCall[];
}

/** A Run file's content as compared by a rerun: text as it is, bytes by their SHA-256 digest. */
function comparableContent(content: string | Uint8Array): string {
  if (typeof content === "string") return content;
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

/** Bytes as UTF-8 text, or null when they are not valid UTF-8. */
function utf8(bytes: Uint8Array): string | null {
  try {
    // ignoreBOM keeps a leading byte order mark, as reading the file as text does.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const scriptSchema = z.string();

export function createToolRunner(options: ToolRunnerOptions): ToolRunner {
  let session: RSession | undefined = options.startR === "now" ? options.rSession() : undefined;
  let engineVersions: REngineVersions | undefined;

  async function callR(method: string, params: unknown, callOptions?: RCallOptions) {
    session ??= options.rSession();
    engineVersions ??= await session.versions();
    return session.call(method, params, callOptions);
  }

  function prepare(toolName: string, rawInput: unknown): { tool: Tool; call: PreparedCall } {
    const tool = options.tools.get(toolName);
    if (tool === undefined) {
      const known = options.tools
        .list()
        .map((t) => t.name)
        .join(", ");
      throw new UnknownToolError(`There is no Tool named "${toolName}". Tools: ${known}.`);
    }
    return { tool, call: tool.prepare(rawInput) };
  }

  /** Execute a prepared call on a Project's files, catching the Tool's failure. */
  async function attempt(
    call: PreparedCall,
    project: ProjectReader,
    signal: AbortSignal | undefined,
  ): Promise<Attempt> {
    const rCalls: RCall[] = [];
    const context: ToolContext = {
      project,
      r: {
        call(method, params, callOptions) {
          // JSON.stringify gives undefined for undefined params, which R reads as none.
          rCalls.push({ method, params: params === undefined ? "null" : JSON.stringify(params) });
          return callR(method, params, callOptions);
        },
      },
      ...(signal === undefined ? {} : { signal }),
      ...(options.library === undefined ? {} : { library: options.library }),
    };
    try {
      return { outcome: { status: "succeeded", result: await call.execute(context) }, rCalls };
    } catch (error) {
      return { outcome: { status: "failed", message: messageOf(error) }, rCalls };
    }
  }

  /** The R versions to record for an attempt: those of the session, if it used R. */
  function rVersionsFor(rCalls: readonly RCall[]): REngineVersions | null {
    return rCalls.length > 0 && engineVersions !== undefined ? { ...engineVersions } : null;
  }

  /** The standalone R script that repeats a Run's R calls, written by the R engine. */
  async function standaloneScript(
    tool: Tool,
    rCalls: readonly RCall[],
    result: ToolResult<unknown>,
    startedAt: string,
    signal: AbortSignal | undefined,
  ): Promise<string> {
    const fingerprint = result.datasetFingerprint ?? null;
    const header = [
      `A Run of the ${tool.name} Tool ${tool.version}, by pk-harness ${options.pkhVersion}, started ${startedAt}.`,
      ...(fingerprint === null ? [] : [`It read the Dataset with fingerprint ${fingerprint}.`]),
    ];
    try {
      return scriptSchema.parse(
        await callR("script", { calls: rCalls, header }, signal === undefined ? {} : { signal }),
      );
    } catch (error) {
      throw new Error(`The Run's standalone R script could not be written: ${messageOf(error)}`, {
        cause: error,
      });
    }
  }

  async function previewOf(
    tool: Tool,
    call: PreparedCall,
    project: Project,
    signal: AbortSignal | undefined,
  ): Promise<unknown> {
    if (call.preview === undefined) {
      throw new ToolPreviewError(`${tool.name} has no preview: run it directly.`);
    }
    try {
      return await call.preview({ project, ...(signal === undefined ? {} : { signal }) });
    } catch (error) {
      throw new ToolPreviewError(messageOf(error), { cause: error });
    }
  }

  return {
    async preview(project, toolName, rawInput, runOptions = {}) {
      const { tool, call } = prepare(toolName, rawInput);
      return previewOf(tool, call, project, runOptions.signal);
    },

    async run(project, toolName, rawInput, runOptions = {}) {
      const { tool, call } = prepare(toolName, rawInput);
      const { signal, previewed } = runOptions;
      if (
        previewed !== undefined &&
        !isDeepStrictEqual(await previewOf(tool, call, project, signal), previewed)
      ) {
        throw new ToolPreviewError(
          `What ${tool.name} would do has changed since its preview, so nothing was run: preview it again and confirm the new preview.`,
        );
      }
      const startedAt = new Date().toISOString();
      const { outcome: executed, rCalls } = await attempt(call, project, signal);

      let outcome = executed;
      let script: string | undefined;
      if (executed.status === "succeeded" && rCalls.length > 0) {
        try {
          script = await standaloneScript(tool, rCalls, executed.result, startedAt, signal);
        } catch (error) {
          outcome = { status: "failed", message: messageOf(error) };
        }
      }
      const rVersions = rVersionsFor(rCalls);

      const common = {
        tool: { name: tool.name, version: tool.version },
        startedAt,
        finishedAt: new Date().toISOString(),
        input: call.recordedInput,
        versions: { pkh: options.pkhVersion, r: rVersions },
      };
      const draft: RunDraft = { ...common, ...recordedFields(outcome) };
      const succeeded = outcome.status === "succeeded" ? outcome.result : undefined;
      const files = succeeded?.files ?? [];
      const runFiles = succeeded?.runFiles ?? [];
      // Outside any try: failing to record a Run is the caller's error, not the Tool's.
      return project.recordRun(draft, files, {
        ...(script === undefined ? {} : { script }),
        ...(runFiles.length === 0 ? {} : { runFiles }),
      });
    },

    async rerun(project, runId, runOptions = {}) {
      const run = await project.readRun(runId);
      const tool = options.tools.get(run.tool.name);
      if (tool === undefined) {
        throw new RerunError(
          `Run ${run.id} used the Tool "${run.tool.name}", which this pk-harness does not have.`,
        );
      }
      if (!tool.rerunnable) {
        throw new RerunError(
          `${tool.name} Runs cannot be rerun: their record leaves out part of the input (such as the path to the original file), so it cannot be repeated from the record.`,
        );
      }
      let call: PreparedCall;
      try {
        call = tool.prepare(run.input);
      } catch (error) {
        throw new RerunError(
          `Run ${run.id}'s recorded input is not valid for ${tool.name} ${tool.version}: ${messageOf(error)}`,
          { cause: error },
        );
      }
      const { before, after } = await project.aroundRun(run.id);
      const { outcome, rCalls } = await attempt(call, before, runOptions.signal);
      const recordedFiles: Record<string, string> = {};
      for (const path of run.files) recordedFiles[path] = await after.readText(path);
      const rerunFiles: Record<string, string> = {};
      const rerunRunFiles: Record<string, string> = {};
      /** The Run files the rerun gave as bytes, compared by digest on both sides. */
      const binary = new Set<string>();
      if (outcome.status === "succeeded") {
        for (const file of outcome.result.files ?? []) rerunFiles[file.path] = file.content;
        for (const file of outcome.result.runFiles ?? []) {
          if (typeof file.content !== "string") binary.add(file.name);
          rerunRunFiles[file.name] = comparableContent(file.content);
        }
      }
      // A Run's own files are compared as text, or by digest when the rerun
      // gave bytes or the recorded file is not UTF-8 text.
      const recordedRunFiles: Record<string, string> = {};
      for (const path of run.runFiles) {
        // Named as the Tool gave it, within runs/<id>/: "note.txt", "two-cmt/model.R".
        const name = path.split("/").slice(2).join("/");
        const bytes = await after.readBytes(path);
        const text = binary.has(name) ? null : utf8(bytes);
        recordedRunFiles[name] = text ?? comparableContent(bytes);
      }
      const differences = compareOutcomes(
        {
          status: run.status,
          summary: run.summary,
          ...(run.output === undefined ? {} : { output: run.output }),
          ...(run.error === undefined ? {} : { error: run.error }),
          datasetFingerprint: run.datasetFingerprint,
          files: recordedFiles,
          runFiles: recordedRunFiles,
        },
        { ...recordedFields(outcome), files: rerunFiles, runFiles: rerunRunFiles },
      );
      return {
        run,
        matches: differences.length === 0,
        differences,
        versionChanges: versionChanges(run, {
          tool: tool.version,
          pkh: options.pkhVersion,
          r: rVersionsFor(rCalls),
        }),
      };
    },

    async close() {
      await session?.close();
      session = undefined;
    },
  };
}

/** What an outcome puts in its Run's record. */
function recordedFields(
  outcome: Outcome,
): Pick<RunDraft, "status" | "summary" | "output" | "error" | "datasetFingerprint"> {
  if (outcome.status === "succeeded") {
    return {
      status: "succeeded",
      summary: outcome.result.summary,
      output: outcome.result.output,
      datasetFingerprint: outcome.result.datasetFingerprint ?? null,
    };
  }
  return {
    status: "failed",
    summary: outcome.message.split("\n", 1)[0] ?? outcome.message,
    error: { message: outcome.message },
    datasetFingerprint: null,
  };
}

/** The software whose version differs between a Run's record and a rerun of it. */
function versionChanges(
  run: RunRecord,
  now: { tool: string; pkh: string; r: REngineVersions | null },
): VersionChange[] {
  const recordedR = run.versions.r;
  const pairs: [string, string | null, string | null][] = [
    [`the ${run.tool.name} Tool`, run.tool.version, now.tool],
    ["pk-harness", run.versions.pkh, now.pkh],
    ["R", recordedR?.version ?? null, now.r?.version ?? null],
  ];
  const packages = new Set([
    ...Object.keys(recordedR?.packages ?? {}),
    ...Object.keys(now.r?.packages ?? {}),
  ]);
  for (const name of packages) {
    pairs.push([name, recordedR?.packages[name] ?? null, now.r?.packages[name] ?? null]);
  }
  return pairs
    .filter(([, recorded, current]) => recorded !== current)
    .map(([software, recorded, now]) => ({ software, recorded, now }));
}
