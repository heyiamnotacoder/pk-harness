import { z } from "zod";
import type { ProjectFile, ProjectReader, RunFile } from "../../project/index.ts";
import type { RCallOptions } from "../../rbridge/index.ts";

/** What a Tool may use while it runs. */
export interface ToolContext {
  /**
   * The Project the Tool runs in, for reading its files: as it is now, or as
   * it was before an earlier Run when that Run is rerun. Tools never write
   * directly.
   */
  readonly project: ProjectReader;
  /** The R engine. R starts on the first call, so Tools that do not use R never start it. */
  readonly r: {
    call(method: string, params: unknown, options?: RCallOptions): Promise<unknown>;
  };
  /** Cancels the Tool. */
  readonly signal?: AbortSignal;
  /**
   * The Published Model library folder (milestone 5), when the runner was
   * given one; Tools that read the library use the shipped one otherwise.
   */
  readonly library?: string;
}

/** What a Tool's preview may use: the Project, read only. Previews never start R. */
export interface PreviewContext {
  readonly project: ProjectReader;
  readonly signal?: AbortSignal;
}

/** What a Tool returns. The runner writes `files` and the Run, then commits them together. */
export interface ToolResult<Output> {
  readonly output: Output;
  /** One line for people, used in the Run's commit message. */
  readonly summary: string;
  /** Files to write into the Project. Written only if the Tool succeeds. */
  readonly files?: readonly ProjectFile[];
  /**
   * Files kept in the Run's own folder (runs/<id>/<name>), such as a fitted
   * Model's engine object: what later Tools read of this Run besides its
   * output. Written only if the Tool succeeds.
   */
  readonly runFiles?: readonly RunFile[];
  /** Fingerprint of the Dataset the Tool read or created. */
  readonly datasetFingerprint?: string | null;
}

/**
 * Why the harness asks the user before the Agent may run a Tool, in every
 * Permission Mode (D32, D41):
 * - `destructive`: it can change or remove earlier work, such as replacing
 *   the Project's Dataset, choosing the Current Model or deleting a Run.
 * - `approval`: what it does is the user's to approve, though it changes no
 *   earlier work, such as the covariate effects a search tests (D41).
 * A Tool with a preview shows it to the user with the question.
 */
export type Confirmation = "destructive" | "approval";

/** A Tool as its author writes it, with typed input and output. */
export interface ToolDefinition<Input, Output, Preview = never> {
  /** Kebab-case, unique: the CLI command, the Agent's tool name and the MCP tool name derive from it. */
  readonly name: string;
  /** For people and for the Agent: what the Tool does and when to use it. */
  readonly description: string;
  /** Recorded in every Run. Bump it whenever the Tool's results could change. */
  readonly version: string;
  readonly input: z.ZodType<Input>;
  readonly output: z.ZodType<Output>;
  /**
   * Whether the harness asks the user before the Agent may run the Tool, in
   * every Permission Mode, and why (see Confirmation). Default: it does not
   * ask.
   */
  readonly confirmation?: Confirmation;
  execute(input: Input, context: ToolContext): Promise<ToolResult<Output>>;
  /**
   * What the Tool would do with this input, shown to the user before they
   * confirm a Run (for example, the de-identification of a Dataset, D36).
   * Writes nothing and records nothing. A preview may reach the Agent, so it
   * must hold no more than the Tool's agentView would: never row-level values.
   * Validated against its schema, like output.
   */
  readonly preview?: {
    readonly output: z.ZodType<Preview>;
    build(input: Input, context: PreviewContext): Promise<Preview>;
    /**
     * What in this preview stops the Tool from running, as sentences for
     * people and the Agent that quote no value: empty when it would run. The
     * harness asks the user to confirm only a call that nothing blocks, and
     * sends a blocked one back to the Agent with its preview. Default: nothing.
     */
    blockers?(preview: Preview): readonly string[];
  };
  /**
   * What of the input is written to the Run, when that must differ from the
   * input itself: for example, a path to the user's original file, which may
   * hold an Identifier (D22). Default: the whole validated input. A Tool
   * that records less than its input cannot be rerun from its Runs.
   */
  recordedInput?(input: Input): unknown;
  /**
   * What of the output the Agent may see (ADR-0002). Called on validated
   * output only; the Agent never receives the raw output.
   */
  agentView(output: Output): unknown;
  /**
   * The Run's own image files (PNG, by their names in runs/<id>/) the Agent
   * may be shown besides its agentView, such as a diagnosis's plots (D34).
   * Images are added to the view, never in place of it, and the harness
   * sends them only where the Dataset Origin allows (public and simulated
   * Datasets, ADR-0002) and the language model accepts them, so a Tool lists
   * them without knowing the Origin. Called on validated output only.
   * Default: none.
   */
  agentImages?(output: Output): readonly string[];
}

/** A call to a Tool whose input has been validated, ready to execute. */
export interface PreparedCall {
  /** The validated input as recorded in the Run (see ToolDefinition.recordedInput). */
  readonly recordedInput: unknown;
  /** Execute the Tool. Its output is validated against the output schema. */
  execute(context: ToolContext): Promise<ToolResult<unknown>>;
  /** What executing would do, for Tools that have a preview. */
  readonly preview?: (context: PreviewContext) => Promise<unknown>;
}

/** A Tool with its types erased, as the registry and runner hold it. */
export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly version: string;
  /** Why the harness asks the user before the Agent runs it; null when it does not (see ToolDefinition.confirmation). */
  readonly confirmation: Confirmation | null;
  /** Whether the Tool shows what it would do before it runs (see ToolDefinition.preview). */
  readonly hasPreview: boolean;
  /** Whether a Run's recorded input is the whole input, so the Run can be rerun from it. */
  readonly rerunnable: boolean;
  /** JSON Schemas of the input and output, for provider tool calling (D19) and MCP. */
  readonly jsonSchema: { readonly input: unknown; readonly output: unknown };
  /** Validate raw input. Throws ToolInputError; invalid input never reaches execution. */
  prepare(rawInput: unknown): PreparedCall;
  /** Validate an output and return what the Agent may see of it. */
  agentView(output: unknown): unknown;
  /** Validate an output and return the names of the Run's own PNG files the Agent may be shown (see ToolDefinition.agentImages). */
  agentImages(output: unknown): readonly string[];
  /** Validate a preview and return what in it stops the Tool from running; empty when nothing does. */
  previewBlockers(preview: unknown): readonly string[];
}

/** The input did not match the Tool's input schema. */
export class ToolInputError extends Error {
  override readonly name = "ToolInputError";
}

/** The Tool produced output that does not match its output schema: a bug in the Tool. */
export class ToolOutputError extends Error {
  override readonly name = "ToolOutputError";
}

/** Define a Tool. The returned Tool validates input before execution and output after it. */
export function defineTool<Input, Output, Preview = never>(
  definition: ToolDefinition<Input, Output, Preview>,
): Tool {
  const validate = <T>(schema: z.ZodType<T>, what: string, value: unknown): T => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new ToolOutputError(
        `${definition.name} produced ${what}:\n${z.prettifyError(parsed.error)}`,
      );
    }
    return parsed.data;
  };
  const parseOutput = (output: unknown): Output =>
    validate(definition.output, "invalid output", output);
  return {
    name: definition.name,
    description: definition.description,
    version: definition.version,
    confirmation: definition.confirmation ?? null,
    hasPreview: definition.preview !== undefined,
    rerunnable: definition.recordedInput === undefined,
    jsonSchema: {
      input: z.toJSONSchema(definition.input, { io: "input" }),
      output: z.toJSONSchema(definition.output, { io: "output" }),
    },
    prepare(rawInput) {
      const parsed = definition.input.safeParse(rawInput);
      if (!parsed.success) {
        throw new ToolInputError(
          `Invalid input for ${definition.name}:\n${z.prettifyError(parsed.error)}`,
        );
      }
      const input = parsed.data;
      const { preview } = definition;
      return {
        recordedInput: definition.recordedInput?.(input) ?? input,
        async execute(context) {
          const result = await definition.execute(input, context);
          return { ...result, output: parseOutput(result.output) };
        },
        ...(preview === undefined
          ? {}
          : {
              preview: async (context: PreviewContext) =>
                validate(preview.output, "an invalid preview", await preview.build(input, context)),
            }),
      };
    },
    agentView(output) {
      return definition.agentView(parseOutput(output));
    },
    agentImages(output) {
      return definition.agentImages?.(parseOutput(output)) ?? [];
    },
    previewBlockers(preview) {
      const { preview: previewing } = definition;
      if (previewing === undefined) return [];
      const parsed = validate(previewing.output, "an invalid preview", preview);
      return previewing.blockers?.(parsed) ?? [];
    },
  };
}
