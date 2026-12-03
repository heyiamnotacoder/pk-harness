import type { Project, ProjectFile, RunDraft, RunRecord } from "../../project/index.ts";
import type { RCallOptions, REngineVersions, RSession } from "../../rbridge/index.ts";
import type { ToolContext } from "./contract.ts";
import type { ToolRegistry } from "./registry.ts";

export interface ToolRunnerOptions {
  readonly tools: ToolRegistry;
  /** The pk-harness version recorded in every Run. */
  readonly pkhVersion: string;
  /** Creates the R session. Called at most once, when a Tool first calls R. */
  readonly rSession: () => RSession;
}

export interface RunOptions {
  readonly signal?: AbortSignal;
}

/**
 * Runs Tools inside Projects. Every way in (the `pkh` commands, the Agent and
 * the MCP adapter) goes through it, so every path produces the same Runs.
 */
export interface ToolRunner {
  /**
   * Validate the input, execute the Tool, write its files and record the Run
   * as one commit. Throws ToolInputError for invalid input (nothing is
   * recorded). A Tool that fails is recorded as a failed Run with its error,
   * and nothing else in the Project changes.
   */
  run(project: Project, toolName: string, input: unknown, options?: RunOptions): Promise<RunRecord>;
  /** Stop the R session, if one was started. */
  close(): Promise<void>;
}

export class UnknownToolError extends Error {
  override readonly name = "UnknownToolError";
}

export function createToolRunner(options: ToolRunnerOptions): ToolRunner {
  let session: RSession | undefined;
  let engineVersions: REngineVersions | undefined;

  async function callR(method: string, params: unknown, callOptions?: RCallOptions) {
    session ??= options.rSession();
    engineVersions ??= await session.versions();
    return session.call(method, params, callOptions);
  }

  return {
    async run(project, toolName, rawInput, runOptions = {}) {
      const tool = options.tools.get(toolName);
      if (tool === undefined) {
        const known = options.tools
          .list()
          .map((t) => t.name)
          .join(", ");
        throw new UnknownToolError(`There is no Tool named "${toolName}". Tools: ${known}.`);
      }
      const call = tool.prepare(rawInput);

      let usedR = false;
      const context: ToolContext = {
        project,
        r: {
          call(method, params, callOptions) {
            usedR = true;
            return callR(method, params, callOptions);
          },
        },
        ...(runOptions.signal === undefined ? {} : { signal: runOptions.signal }),
      };
      const startedAt = new Date().toISOString();
      const record = (
        outcome: Pick<RunDraft, "status" | "summary" | "output" | "error" | "datasetFingerprint">,
      ): RunDraft => ({
        tool: { name: tool.name, version: tool.version },
        startedAt,
        finishedAt: new Date().toISOString(),
        input: call.recordedInput,
        versions: {
          pkh: options.pkhVersion,
          r: usedR && engineVersions !== undefined ? { ...engineVersions } : null,
        },
        ...outcome,
      });

      let draft: RunDraft;
      let files: readonly ProjectFile[] = [];
      try {
        const result = await call.execute(context);
        files = result.files ?? [];
        draft = record({
          status: "succeeded",
          summary: result.summary,
          output: result.output,
          datasetFingerprint: result.datasetFingerprint ?? null,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        draft = record({
          status: "failed",
          summary: message.split("\n", 1)[0] ?? message,
          error: { message },
          datasetFingerprint: null,
        });
      }
      // Outside the try: failing to record a Run is the caller's error, not the Tool's.
      return project.recordRun(draft, files);
    },

    async close() {
      await session?.close();
      session = undefined;
    },
  };
}
