// What a validation run records: each case's patient as the Model saw it
// (covariates, parameters, warnings) and its comparisons, with the case
// file's version, sources and tolerances (so a results file stands on its own
// as evidence for V1-2's report), the library's fingerprint, the versions and
// the machine.
import { z } from "zod";
import { readResultsFiles, writeResultsFile } from "../../files/index.ts";
import { environmentSchema, rVersionsSchema } from "../../machine/index.ts";
import { agrees, MEASURES, type Comparison } from "./judge.ts";

/** Bumped when the file's shape changes. */
export const DOSING_FORMAT = 1;

const comparison = z.object({
  kind: z.enum(["exposure", "status", "range"]),
  check: z.string(),
  expected: z.string(),
  actual: z.string().nullable(),
  expectedValue: z.number().nullable(),
  actualValue: z.number().nullable(),
  unit: z.string().nullable(),
  tolerance: z.string().nullable(),
  measure: z.enum(MEASURES).nullable(),
  difference: z.number().nullable(),
  allowed: z.number().nullable(),
  rule: z.string().nullable(),
  within: z.boolean(),
  explained: z.object({ reason: z.string(), expected: z.string(), holds: z.boolean() }).nullable(),
  source: z.string(),
  location: z.string(),
  note: z.string().nullable(),
}) satisfies z.ZodType<Comparison>;

const caseResult = z.object({
  id: z.string(),
  description: z.string(),
  drug: z.string(),
  model: z.string(),
  status: z.enum(["succeeded", "failed"]),
  /** Why the Run failed. */
  error: z.string().nullable(),
  /** Wall-clock seconds of the individualize-dose Run. */
  seconds: z.number().nullable(),
  /** The patient as the Model saw them; null when the Run failed. */
  patient: z
    .object({
      approach: z.string(),
      covariates: z.array(
        z.object({ name: z.string(), value: z.number(), unit: z.string().nullable() }),
      ),
      parameters: z.array(z.object({ name: z.string(), unit: z.string(), typical: z.number() })),
      /** Extrapolation and other warnings, word for word. */
      warnings: z.array(z.string()),
    })
    .nullable(),
  comparisons: z.array(comparison),
});

const dosingResults = z.object({
  format: z.literal(DOSING_FORMAT),
  startedAt: z.string(),
  finishedAt: z.string(),
  cases: z.object({
    version: z.string(),
    /** Repository-relative. */
    file: z.string(),
    sources: z.record(z.string(), z.object({ citation: z.string(), url: z.string() })),
    tolerances: z.record(z.string(), z.record(z.string(), z.union([z.number(), z.string()]))),
  }),
  /** SHA-256 of every library file read. */
  library: z.string(),
  results: z.array(caseResult),
  versions: z.object({
    pkh: z.string(),
    /** The repository commit, `-dirty` when files differed; null when git could not tell. */
    commit: z.string().nullable(),
    /** The individualize-dose Tool's version. */
    individualizeDose: z.string(),
    r: rVersionsSchema,
  }),
  environment: environmentSchema,
});

export type DosingResults = z.output<typeof dosingResults>;
export type DosingCaseResult = z.output<typeof caseResult>;

/** Writes `results` into `folder`, named by start time and platform, and returns the file's path. */
export function writeDosingResults(folder: string, results: DosingResults): Promise<string> {
  const { os, machine } = results.environment;
  return writeResultsFile(folder, results.startedAt, [os.platform, machine.arch], results);
}

/** Every results file (`*.json`) in `folder`, oldest first. Fails naming a file it cannot read. */
export function readDosingResults(folder: string): Promise<DosingResults[]> {
  return readResultsFiles(
    folder,
    dosingResults,
    "a dose individualization validation results file",
  );
}

/** Whether the case ran and every check agrees with its paper (see `agrees`). */
export function caseAgrees(result: DosingCaseResult): boolean {
  return result.status === "succeeded" && result.comparisons.every(agrees);
}

/** Whether every case ran and every check agrees with its paper. */
export function allAgree(results: readonly DosingCaseResult[]): boolean {
  return results.every(caseAgrees);
}
