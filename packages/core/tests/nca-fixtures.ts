// Shared helpers for the nca Tool's validation tests: write simulated
// NONMEM-style datasets, import them into a new Project and run NCA through
// the Tool runner with real R.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";
import {
  initProject,
  type NcaOutput,
  type Project,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";

export type SingleDoseNca = Extract<NcaOutput, { regimen: "single-dose" }>;
export type SteadyStateNca = Extract<NcaOutput, { regimen: "steady-state" }>;

export const benchmarks = (path: string) =>
  fileURLToPath(new URL(`../../../benchmarks/${path}`, import.meta.url));

export interface Subject {
  readonly id: number;
  /** The amount of each dose. */
  readonly dose: number;
  /** When each dose was given. Default: one dose at time 0. */
  readonly doseTimes?: readonly number[];
  /** Each infusion's duration, or one per dose, written in a DUR column when any subject has one. */
  readonly duration?: number | readonly number[];
  /** A concentration is a number, or a BLQ marker such as "<1" (BLQ, LLOQ 1) or "BLQ". */
  readonly samples: readonly (readonly [time: number, concentration: number | string])[];
}

/**
 * Write subjects as a NONMEM-style CSV at full double precision, sorted by
 * time, with a dose record before an observation at the same time, and a DUR
 * column when any subject gives its infusions' duration.
 */
export async function writeDataset(subjects: readonly Subject[]): Promise<string> {
  const dur = subjects.some((subject) => subject.duration !== undefined);
  const cell = (value: number | undefined) =>
    dur ? `,${value === undefined ? "." : String(value)}` : "";
  const rows = [`ID,TIME,DV,AMT,EVID,MDV${dur ? ",DUR" : ""}`];
  for (const { id, dose, doseTimes = [0], duration, samples } of subjects) {
    const records = [
      ...doseTimes.map((time, i) => ({
        time,
        row: `${String(id)},${String(time)},.,${String(dose)},1,1${cell(typeof duration === "object" ? duration[i] : duration)}`,
      })),
      ...samples.map(([time, concentration]) => ({
        time,
        row: `${String(id)},${String(time)},${String(concentration)},0,0,0${cell(undefined)}`,
      })),
    ];
    // Array.prototype.sort is stable, so doses stay before observations at the same time.
    rows.push(...records.sort((a, b) => a.time - b.time).map((record) => record.row));
  }
  const file = join(await mkdtemp(join(tmpdir(), "pkh-nca-data-")), "data.csv");
  await writeFile(file, `${rows.join("\n")}\n`);
  return file;
}

export interface ImportOptions {
  readonly origin?: "public" | "simulated";
  readonly units?: Record<string, string>;
  /** The route recorded with the Dataset. */
  readonly route?: string;
}

/** A new Project holding the file as its Dataset. */
export async function projectWith(
  runner: ToolRunner,
  file: string,
  options: ImportOptions = {},
): Promise<Project> {
  const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-nca-")));
  const run = await runner.run(project, "import-dataset", {
    file,
    origin: options.origin ?? "simulated",
    units: options.units ?? { TIME: "h", DV: "mg/L", AMT: "mg" },
    ...(options.route === undefined ? {} : { route: options.route }),
  });
  expect(run.status, run.error?.message).toBe("succeeded");
  return project;
}

/** Run NCA and return its output; the Run must succeed. */
export async function runNca(
  runner: ToolRunner,
  project: Project,
  input: object,
): Promise<NcaOutput> {
  const run: RunRecord = await runner.run(project, "nca", input);
  expect(run.status, run.error?.message).toBe("succeeded");
  return run.output as NcaOutput;
}

/** Relative difference, for tolerances stated as a fraction of the expected value. */
export const relative = (actual: number | null | undefined, expected: number) =>
  Math.abs((actual ?? Number.NaN) - expected) / Math.abs(expected);

export function subjectOf<S extends { readonly id: number }>(
  output: { readonly subjects: readonly S[] },
  id: number,
): S {
  const subject = output.subjects.find((s) => s.id === id);
  if (subject === undefined) throw new Error(`No results for subject ${String(id)}.`);
  return subject;
}

/** Floating-point rounding only: R's regression and PKNCA's sums on exact inputs. */
export const EXACT = 1e-9;

/** A reference table (benchmarks/reference/README.md), as numbers by column. */
export async function readReference(name: string): Promise<Record<string, number>[]> {
  const [header, ...lines] = (await readFile(benchmarks(`reference/${name}`), "utf8"))
    .trim()
    .split("\n");
  const columns = (header ?? "").split(",");
  return lines.map((line) => {
    const cells = line.split(",").map(Number);
    return Object.fromEntries(columns.map((column, i) => [column, cells[i] ?? Number.NaN]));
  });
}
