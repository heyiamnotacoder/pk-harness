// The benchmark's task set: plain-language Agent tasks on public and simulated
// Datasets, each with the calls an expert would make, the results the Tools
// must produce and, for a Model-building task, the expert's Final Model, read
// from a versioned JSON file.
import { access, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DOSE_ROUTES } from "@pkh/core";
import { z } from "zod";
import { expectedModel } from "./expected-model.ts";
import { parsePath } from "./path.ts";

/** The Tool that makes a Model the Current Model, which a Model-building task's Final Model is. */
export const SELECTION_TOOL = "select-model";

/** Relative tolerance of a numeric result when the task gives none. */
const DEFAULT_RELATIVE_TOLERANCE = 1e-6;

const expectedCall = z
  .object({
    /** A Tool, or a harness action such as `read_playbook`. */
    name: z.string().min(1),
    /** The input an expert would give; the scripted expert sends it as is. */
    input: z.record(z.string(), z.unknown()),
    /**
     * Whether the Agent must make it too. The scripted expert makes every
     * call; one the Agent may do another way (a fit by fit-model or by
     * fit-models) is not required, and the result it leads to is checked.
     */
    required: z.boolean().default(true),
    /**
     * Other Tools that do the same job, any of which the Agent may make in
     * its place (covariate-search compares the Models it fits, as
     * compare-models does). The scripted expert makes the call itself. An
     * expected result should not come from a call with alternatives, since
     * the Agent may not have run that Tool.
     */
    alternatives: z.array(z.string().min(1)).default([]),
  })
  .strict();

const expectedResult = z
  .object({
    /** What the result is, in words, for the summary. */
    name: z.string().min(1),
    /** The Tool whose last succeeded Run in the repetition holds the result. */
    tool: z.string().min(1),
    /** Where in that Run's output, such as `subjects[id=1].cmax`. */
    path: z.string().min(1),
    value: z.union([z.number(), z.string()]),
    /** For numbers: the largest accepted |actual − value| / |value|. */
    relativeTolerance: z.number().nonnegative().default(DEFAULT_RELATIVE_TOLERANCE),
    /** Where the expected value comes from. */
    source: z.string().min(1),
  })
  .strict();

const task = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use a kebab-case id."),
    /** What the task checks, for whoever reads the results. */
    description: z.string().min(1),
    /** Imported through the Tool runner before the Agent starts, as Run 0001. */
    dataset: z
      .object({
        /** Relative to the task file. */
        file: z.string().min(1),
        origin: z.enum(["public", "simulated"]),
        units: z.record(z.string(), z.string()),
        /** How the doses were given, recorded with the Dataset; fitting a Model needs it. */
        route: z.enum(DOSE_ROUTES).optional(),
      })
      .strict(),
    /** The user's one message, in plain language. */
    prompt: z.string().min(1),
    expected: z
      .object({
        /** In order; the Agent may make other calls in between. */
        calls: z.array(expectedCall),
        results: z.array(expectedResult),
        /** A Model-building task's expert Final Model, compared with the Current Model at the end. */
        model: expectedModel.optional(),
      })
      .strict(),
  })
  .strict();

/** Bumped whenever a task, prompt or expected value changes. */
const version = z.string().regex(/^\d+\.\d+\.\d+$/, "Use a version such as 1.0.0.");

/** The version and each task are checked on their own, so one problem does not hide the others. */
const taskSet = z.object({ version: z.unknown(), tasks: z.array(z.unknown()).min(1) }).strict();

export type ExpectedCall = z.output<typeof expectedCall>;
export { MEAN_ABSORPTION_TIME, type ExpectedModel } from "./expected-model.ts";
export type ExpectedResult = z.output<typeof expectedResult>;
/** One benchmark task. Its Dataset file is an absolute path. */
export type Task = z.output<typeof task>;

export interface TaskSet {
  readonly version: string;
  /** The task file it was read from. */
  readonly file: string;
  readonly tasks: readonly Task[];
}

/** A task file that cannot be used, with every problem found. */
export class TaskSetError extends Error {
  override readonly name = "TaskSetError";
  readonly problems: readonly string[];

  constructor(file: string, problems: readonly string[]) {
    super(`${file} has problems:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    this.problems = problems;
  }
}

/** Reads and checks a task file. Fails with a `TaskSetError` listing every problem. */
export async function loadTaskSet(file: string): Promise<TaskSet> {
  const path = resolve(file);
  let json: unknown;
  try {
    json = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new TaskSetError(path, [`The file is not valid JSON: ${error.message}`]);
    }
    throw error;
  }

  const problems: string[] = [];
  const issues = (error: z.ZodError, prefix: string) =>
    error.issues.map(
      (issue) =>
        `${[prefix, ...issue.path].filter((p) => p !== "").join(".") || "(file)"}: ${issue.message}`,
    );
  const parsed = taskSet.safeParse(json);
  if (!parsed.success) problems.push(...issues(parsed.error, ""));
  const parsedVersion = version.safeParse(parsed.data?.version);
  if (parsed.success && !parsedVersion.success) {
    problems.push(...issues(parsedVersion.error, "version"));
  }
  const tasks: Task[] = [];
  (parsed.data?.tasks ?? []).forEach((value, index) => {
    const parsedTask = task.safeParse(value);
    if (!parsedTask.success) {
      problems.push(...issues(parsedTask.error, `tasks.${String(index)}`));
      return;
    }
    const t = parsedTask.data;
    tasks.push({ ...t, dataset: { ...t.dataset, file: resolve(dirname(path), t.dataset.file) } });
  });

  const seen = new Set<string>();
  for (const t of tasks) {
    if (seen.has(t.id)) problems.push(`The task "${t.id}" is listed twice.`);
    seen.add(t.id);
    try {
      await access(t.dataset.file);
    } catch {
      problems.push(`${t.id}: the Dataset file ${t.dataset.file} does not exist.`);
    }
    const calls = new Set(t.expected.calls.map((call) => call.name));
    for (const result of t.expected.results) {
      if (!calls.has(result.tool)) {
        problems.push(
          `${t.id}, "${result.name}": the Tool "${result.tool}" is not one of the expected calls.`,
        );
      }
      if (parsePath(result.path) === undefined) {
        problems.push(`${t.id}, "${result.name}": "${result.path}" is not a valid result path.`);
      }
    }
    if (t.expected.model !== undefined && !calls.has(SELECTION_TOOL)) {
      problems.push(
        `${t.id}: its Final Model is the Current Model, so the expected calls need a ${SELECTION_TOOL} call.`,
      );
    }
  }

  if (problems.length > 0 || parsedVersion.data === undefined) {
    throw new TaskSetError(path, problems);
  }
  return { version: parsedVersion.data, file: path, tasks };
}
