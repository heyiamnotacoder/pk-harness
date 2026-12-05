// The benchmark: every chosen task, repeated in each Permission Mode, one
// repetition at a time so repetitions never compete for R or the provider.
import type { RunVersions, ToolRunner } from "@pkh/core";
import type { PermissionMode, Playbooks, ProviderConnection } from "@pkh/harness";
import type { Repetition } from "../../results/index.ts";
import type { Task, TaskSet } from "../../tasks/index.ts";
import { runRepetitionWithVersions, type Limits } from "./repetition.ts";

export interface BenchmarkOptions {
  readonly taskSet: TaskSet;
  /** The ids of the tasks to run; all by default. */
  readonly tasks?: readonly string[];
  readonly modes: readonly PermissionMode[];
  /** Repetitions of each task in each mode. */
  readonly repeats: number;
  /** The connection for a task: the same language model for every task, or the scripted expert. */
  readonly connectionFor: (task: Task) => ProviderConnection;
  readonly runner: ToolRunner;
  readonly playbooks: Playbooks;
  readonly limits: Limits;
  /** Called after each repetition, for progress. */
  readonly onRepetition?: (repetition: Repetition) => void;
}

export interface BenchmarkRun {
  readonly repetitions: readonly Repetition[];
  /** R and its packages, from the first Run that used R; `null` if none did. */
  readonly r: RunVersions["r"];
}

/** Runs the benchmark. Fails before starting when a task id is unknown. */
export async function runBenchmark(options: BenchmarkOptions): Promise<BenchmarkRun> {
  const tasks = chosenTasks(options.taskSet, options.tasks);
  const repetitions: Repetition[] = [];
  let r: RunVersions["r"] = null;
  for (const task of tasks) {
    const connection = options.connectionFor(task);
    for (const mode of options.modes) {
      for (let index = 1; index <= options.repeats; index += 1) {
        const outcome = await runRepetitionWithVersions({
          task,
          mode,
          index,
          connection,
          runner: options.runner,
          playbooks: options.playbooks,
          limits: options.limits,
        });
        r ??= outcome.r;
        repetitions.push(outcome.repetition);
        options.onRepetition?.(outcome.repetition);
      }
    }
  }
  return { repetitions, r };
}

function chosenTasks(taskSet: TaskSet, ids: readonly string[] | undefined): readonly Task[] {
  if (ids === undefined) return taskSet.tasks;
  const unknown = ids.filter((id) => !taskSet.tasks.some((task) => task.id === id));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown task ${unknown.join(", ")}. The tasks are: ${taskSet.tasks.map((task) => task.id).join(", ")}.`,
    );
  }
  return taskSet.tasks.filter((task) => ids.includes(task.id));
}
