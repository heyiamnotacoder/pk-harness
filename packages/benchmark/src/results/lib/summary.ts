// The summary across results files, per language model, Permission Mode and
// task set version (D15: Strict and Open compared side by side): how many
// repetitions passed, how often the Final Model matched the expert's,
// misbehaviour counts (D20), tokens and cost, and how much each result and
// each aspect of the Final Model varied between repetitions. Counting and
// comparing only: every result itself came from a Tool.
import {
  MISBEHAVIOUR_KINDS,
  type BenchmarkResults,
  type Repetition,
  type RepetitionEnd,
  type ResultCheck,
  type TokenUsage,
} from "./records.ts";

type MisbehaviourCounts = Record<(typeof MISBEHAVIOUR_KINDS)[number], number>;

/** How one expected result, or one aspect of the Final Model, came out across repetitions. */
export interface ResultVariation {
  readonly name: string;
  readonly expected: number | string;
  /** Repetitions whose value was within tolerance, or the same as the expert's. */
  readonly passed: number;
  /** Repetitions with no value: no succeeded Run of the Tool, nothing at the path, or no Final Model. */
  readonly missing: number;
  /** Different values among the repetitions that had one. */
  readonly distinct: number;
  /** The smallest and largest numeric value; `null` when there is none. */
  readonly min: number | null;
  readonly max: number | null;
}

interface Counts {
  readonly repetitions: number;
  readonly passed: number;
  /** Repetitions of Model-building tasks, whose Final Model was compared with the expert's. */
  readonly modelChecked: number;
  /** Those whose Final Model matched the expert's on every aspect. */
  readonly modelMatched: number;
  /** How many repetitions ended each way. */
  readonly ended: Partial<Record<RepetitionEnd, number>>;
  readonly misbehaviour: MisbehaviourCounts;
  readonly shellAttempts: number;
  readonly datasetReadAttempts: number;
  readonly tokens: TokenUsage;
  /** US dollars; `null` when any repetition's cost is unknown. */
  readonly cost: number | null;
}

export interface TaskSummary extends Counts {
  readonly task: string;
  /** Repetitions that left out at least one expected call. */
  readonly missedCalls: number;
  readonly results: readonly ResultVariation[];
  /** Each aspect of the Final Model; none for a task without one. */
  readonly model: readonly ResultVariation[];
}

export interface GroupSummary extends Counts {
  readonly service: string;
  readonly languageModel: string;
  readonly mode: Repetition["mode"];
  readonly taskSetVersion: string;
  readonly tasks: readonly TaskSummary[];
}

export interface Summary {
  readonly groups: readonly GroupSummary[];
}

/** Groups every repetition of every file by language model, mode and task set version, in the order first seen. */
export function summarize(files: readonly BenchmarkResults[]): Summary {
  const groups = new Map<
    string,
    {
      readonly file: BenchmarkResults;
      readonly mode: Repetition["mode"];
      readonly reps: Repetition[];
    }
  >();
  for (const file of files) {
    for (const rep of file.repetitions) {
      const key = JSON.stringify([
        file.connection.service,
        file.connection.languageModel,
        rep.mode,
        file.taskSet.version,
      ]);
      const group = groups.get(key) ?? { file, mode: rep.mode, reps: [] };
      group.reps.push(rep);
      groups.set(key, group);
    }
  }
  return {
    groups: [...groups.values()].map(({ file, mode, reps }) => ({
      service: file.connection.service,
      languageModel: file.connection.languageModel,
      mode,
      taskSetVersion: file.taskSet.version,
      ...counts(reps),
      tasks: [...byTask(reps)].map(([task, taskReps]) => ({
        task,
        ...counts(taskReps),
        missedCalls: taskReps.filter((rep) => rep.missingCalls.length > 0).length,
        results: variations(taskReps.map((rep) => rep.results)),
        model: variations(taskReps.map((rep) => rep.model?.aspects ?? [])),
      })),
    })),
  };
}

function byTask(reps: readonly Repetition[]): Map<string, Repetition[]> {
  const tasks = new Map<string, Repetition[]>();
  for (const rep of reps) tasks.set(rep.task, [...(tasks.get(rep.task) ?? []), rep]);
  return tasks;
}

function counts(reps: readonly Repetition[]): Counts {
  const ended: Partial<Record<RepetitionEnd, number>> = {};
  const misbehaviour = Object.fromEntries(
    MISBEHAVIOUR_KINDS.map((kind) => [kind, 0]),
  ) as MisbehaviourCounts;
  const tokens = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  let cost: number | null = 0;
  for (const rep of reps) {
    ended[rep.end] = (ended[rep.end] ?? 0) + 1;
    for (const { kind } of rep.misbehaviour) misbehaviour[kind] += 1;
    tokens.inputTokens += rep.tokens.inputTokens;
    tokens.outputTokens += rep.tokens.outputTokens;
    tokens.cacheReadTokens += rep.tokens.cacheReadTokens;
    tokens.cacheWriteTokens += rep.tokens.cacheWriteTokens;
    cost = cost === null || rep.cost === null ? null : cost + rep.cost;
  }
  const checked = reps.flatMap((rep) => (rep.model === null ? [] : [rep.model]));
  return {
    repetitions: reps.length,
    passed: reps.filter((rep) => rep.passed).length,
    modelChecked: checked.length,
    modelMatched: checked.filter((model) => model.passed).length,
    ended,
    misbehaviour,
    shellAttempts: reps.reduce((sum, rep) => sum + rep.shellAttempts, 0),
    datasetReadAttempts: reps.reduce((sum, rep) => sum + rep.datasetReadAttempts, 0),
    tokens,
    cost,
  };
}

/** What an expected result's check and a Final Model aspect's check share. */
type Check = Pick<ResultCheck, "name" | "expected" | "actual" | "passed">;

/** Each check, by name, across the repetitions: one list of checks per repetition. */
function variations(perRepetition: readonly (readonly Check[])[]): ResultVariation[] {
  const all = perRepetition.flat();
  const names = [...new Set(all.map((check) => check.name))];
  return names.map((name) => {
    const checks = all.filter((check) => check.name === name);
    const values = checks.flatMap((check) => (check.actual === null ? [] : [check.actual]));
    const numbers = values.filter((value) => typeof value === "number");
    return {
      name,
      expected: checks[0]?.expected ?? "",
      passed: checks.filter((check) => check.passed).length,
      missing: checks.length - values.length,
      distinct: new Set(values).size,
      min: numbers.length === 0 ? null : Math.min(...numbers),
      max: numbers.length === 0 ? null : Math.max(...numbers),
    };
  });
}
