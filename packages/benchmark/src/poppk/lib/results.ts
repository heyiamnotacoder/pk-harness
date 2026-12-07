// What a validation run records: each case's fit and its comparisons, with
// the case file's version, sources and tolerances (so a results file stands
// on its own as evidence), the versions and the machine.
import { z } from "zod";
import { readResultsFiles, writeResultsFile } from "../../files/index.ts";
import { environmentSchema, rVersionsSchema } from "../../machine/index.ts";
import { MEASURES, type Comparison } from "./compare.ts";

/** Bumped when the file's shape changes. */
export const POPPK_FORMAT = 1;

const comparison = z.object({
  quantity: z.string(),
  reference: z.number(),
  referenceSe: z.number().nullable(),
  source: z.string(),
  actual: z.number().nullable(),
  tolerance: z.string(),
  measure: z.enum(MEASURES),
  difference: z.number().nullable(),
  allowed: z.number(),
  within: z.boolean(),
  note: z.string().nullable(),
}) satisfies z.ZodType<Comparison>;

const caseResult = z.object({
  id: z.string(),
  description: z.string(),
  /** Repository-relative. */
  dataset: z.string(),
  status: z.enum(["succeeded", "failed"]),
  /** Why the import or the fit failed. */
  error: z.string().nullable(),
  /** Wall-clock seconds of the fit-model Run. */
  seconds: z.number().nullable(),
  fit: z
    .object({
      method: z.string(),
      seed: z.number().nullable(),
      subjects: z.number().int(),
      observations: z.number().int(),
      covarianceStep: z.string(),
      warnings: z.array(z.string()),
    })
    .nullable(),
  comparisons: z.array(comparison),
});

const popPkResults = z.object({
  format: z.literal(POPPK_FORMAT),
  startedAt: z.string(),
  finishedAt: z.string(),
  cases: z.object({
    version: z.string(),
    /** Repository-relative. */
    file: z.string(),
    sources: z.record(z.string(), z.object({ citation: z.string(), where: z.string() })),
    tolerances: z.record(z.string(), z.record(z.string(), z.union([z.number(), z.string()]))),
  }),
  results: z.array(caseResult),
  versions: z.object({
    pkh: z.string(),
    /** The repository commit, `-dirty` when files differed; null when git could not tell. */
    commit: z.string().nullable(),
    /** The fit-model Tool's version. */
    fitModel: z.string(),
    r: rVersionsSchema,
  }),
  environment: environmentSchema,
});

export type PopPkResults = z.output<typeof popPkResults>;
export type CaseResult = z.output<typeof caseResult>;

/** Writes `results` into `folder`, named by start time and platform, and returns the file's path. */
export function writePopPkResults(folder: string, results: PopPkResults): Promise<string> {
  const { os, machine } = results.environment;
  return writeResultsFile(folder, results.startedAt, [os.platform, machine.arch], results);
}

/** Every results file (`*.json`) in `folder`, oldest first. Fails naming a file it cannot read. */
export function readPopPkResults(folder: string): Promise<PopPkResults[]> {
  return readResultsFiles(folder, popPkResults, "a Population PK validation results file");
}

/** Whether the case fitted and every comparison is within its tolerance. */
export function caseWithin(result: CaseResult): boolean {
  return result.status === "succeeded" && result.comparisons.every((c) => c.within);
}

/** Whether every case fitted and every comparison is within its tolerance. */
export function allWithin(results: readonly CaseResult[]): boolean {
  return results.every(caseWithin);
}
