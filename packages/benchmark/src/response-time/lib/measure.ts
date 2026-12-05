// The timing protocol. Each Dataset gets a Project of its own, imported once
// (untimed). A cold sample is one NCA through a new runner, so R starts and
// loads its packages inside the timed call. A background sample is the first
// NCA through a new warm runner, as the chat opens one (D25), taken after an
// untimed pause standing for the user typing and the Agent answering, while R
// starts in the background. A warm sample is one NCA through a warm runner
// whose R is already running, after one untimed warm-up NCA. Every
// sample is a whole `runner.run`, as the user waits for it: R's work, the
// standalone script and the Run's commit. Closing R is never timed. Node's
// own start-up (for `pkh nca`) is not included.
import { mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  initProject,
  type Project,
  type REngineVersions,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";
import { z } from "zod";
import type { BenchmarkDataset } from "./datasets.ts";
import type { Measurement, ResponseTimeResults } from "./results.ts";

export interface MeasureOptions {
  readonly datasets: readonly BenchmarkDataset[];
  /** Timed samples per Dataset and mode. */
  readonly repeats: number;
  /** The folder Dataset files are relative to. */
  readonly root: string;
  /** Where the benchmark's Projects are created, one subfolder each. */
  readonly workspace: string;
  /** A new Tool runner with its own R: started on first use, or at once when warm. */
  readonly createRunner: (options: { readonly warm: boolean }) => ToolRunner;
  /** Milliseconds from a fixed point; default `performance.now`. */
  readonly now?: () => number;
  /** Waits that many milliseconds; default a timer. */
  readonly wait?: (ms: number) => Promise<void>;
  /** Called after each timed sample, for progress. */
  readonly onSample?: (dataset: string, mode: Measurement["mode"], ms: number) => void;
}

/** The measured part of a results file. */
export interface Measured {
  readonly datasets: ResponseTimeResults["datasets"];
  readonly measurements: Measurement[];
  /** R and package versions, from the last NCA Run. */
  readonly r: REngineVersions | null;
}

const NCA_INPUT = {};

/**
 * Between opening a chat and the Agent's first Tool call the user types a
 * request and the Agent answers it: a few seconds, taken as 5 s, in which a
 * warm runner's R starts in the background.
 */
export const BACKGROUND_PAUSE_MS = 5000;

const COLD = { warm: false };
const WARM = { warm: true };

export async function measureResponseTimes(options: MeasureOptions): Promise<Measured> {
  const now = options.now ?? (() => performance.now());
  const wait =
    options.wait ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));
  const withRunner = <T>(kind: { warm: boolean }, use: (runner: ToolRunner) => Promise<T>) =>
    withNewRunner(() => options.createRunner(kind), use);
  const datasets: Measured["datasets"][number][] = [];
  const measurements: Measurement[] = [];
  let r: REngineVersions | null = null;

  /** One timed NCA; a failed Run stops the benchmark, since its time means nothing. */
  async function timedNca(runner: ToolRunner, project: Project, dataset: string): Promise<number> {
    const started = now();
    const run = await runner.run(project, "nca", NCA_INPUT);
    const ms = now() - started;
    succeeded(run, `NCA on ${dataset}`);
    r = run.versions.r;
    return ms;
  }

  for (const dataset of options.datasets) {
    const project = await initProject(await mkdtemp(join(options.workspace, `${dataset.name}-`)));
    await withRunner(COLD, async (runner) => {
      const run = await runner.run(project, "import-dataset", {
        ...dataset.import,
        file: resolve(options.root, dataset.file),
      });
      succeeded(run, `Importing ${dataset.name}`);
      datasets.push({ name: dataset.name, file: dataset.file, ...counts(run.output) });
    });

    const cold: number[] = [];
    for (let i = 0; i < options.repeats; i++) {
      const ms = await withRunner(COLD, (runner) => timedNca(runner, project, dataset.name));
      cold.push(ms);
      options.onSample?.(dataset.name, "cold", ms);
    }
    measurements.push({ dataset: dataset.name, mode: "cold", samplesMs: cold });

    const background: number[] = [];
    for (let i = 0; i < options.repeats; i++) {
      const ms = await withRunner(WARM, async (runner) => {
        await wait(BACKGROUND_PAUSE_MS);
        return timedNca(runner, project, dataset.name);
      });
      background.push(ms);
      options.onSample?.(dataset.name, "background", ms);
    }
    measurements.push({ dataset: dataset.name, mode: "background", samplesMs: background });

    const warm: number[] = [];
    await withRunner(WARM, async (runner) => {
      await timedNca(runner, project, dataset.name); // warm-up: starts R
      for (let i = 0; i < options.repeats; i++) {
        const ms = await timedNca(runner, project, dataset.name);
        warm.push(ms);
        options.onSample?.(dataset.name, "warm", ms);
      }
    });
    measurements.push({ dataset: dataset.name, mode: "warm", samplesMs: warm });
  }
  return { datasets, measurements, r };
}

async function withNewRunner<T>(
  createRunner: () => ToolRunner,
  use: (runner: ToolRunner) => Promise<T>,
): Promise<T> {
  const runner = createRunner();
  try {
    return await use(runner);
  } finally {
    await runner.close();
  }
}

function succeeded(run: RunRecord, what: string): void {
  if (run.status !== "succeeded") {
    throw new Error(`${what} failed: ${run.error?.message ?? run.summary}`);
  }
}

/** Subjects and observations from an import Run's output: bookkeeping, for the results file. */
const importCounts = z.object({ subjects: z.number().int(), observations: z.number().int() });

function counts(output: unknown): z.output<typeof importCounts> {
  return importCounts.parse(output);
}
