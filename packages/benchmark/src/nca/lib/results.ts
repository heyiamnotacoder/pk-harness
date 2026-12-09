// What an arm 1 run records: each case's comparisons, subject by subject,
// with the case file's version, sources and tolerance (so a results file
// stands on its own as evidence), the versions and the machine.
import { z } from "zod";
import { readResultsFiles, writeResultsFile } from "../../files/index.ts";
import { environmentSchema, rVersionsSchema } from "../../machine/index.ts";
import type { NcaComparison } from "./compare.ts";

/** Bumped when the file's shape changes. */
export const NCA_FORMAT = 1;

const comparison = z.object({
  subject: z.number(),
  parameter: z.string(),
  column: z.string(),
  reference: z.number().nullable(),
  actual: z.number().nullable(),
  difference: z.number().nullable(),
  exact: z.boolean(),
  within: z.boolean(),
}) satisfies z.ZodType<NcaComparison>;

const caseResult = z.object({
  id: z.string(),
  description: z.string(),
  /** Repository-relative. */
  dataset: z.string(),
  /** Repository-relative. */
  reference: z.string(),
  source: z.string(),
  status: z.enum(["succeeded", "failed"]),
  /** Why the import or the NCA failed. */
  error: z.string().nullable(),
  /** Wall-clock seconds of the nca Run. */
  seconds: z.number().nullable(),
  /** What the Run recorded of how it analysed the data, such as "Single-dose NCA (...) for 12 subjects". */
  summary: z.string().nullable(),
  comparisons: z.array(comparison),
});

const ncaResults = z.object({
  format: z.literal(NCA_FORMAT),
  startedAt: z.string(),
  finishedAt: z.string(),
  cases: z.object({
    version: z.string(),
    /** Repository-relative. */
    file: z.string(),
    sources: z.record(z.string(), z.object({ citation: z.string(), where: z.string() })),
    tolerance: z.object({ relative: z.number(), reason: z.string() }),
  }),
  results: z.array(caseResult),
  versions: z.object({
    pkh: z.string(),
    /** The repository commit, `-dirty` when files differed; null when git could not tell. */
    commit: z.string().nullable(),
    /** The nca Tool's version. */
    nca: z.string(),
    r: rVersionsSchema,
  }),
  environment: environmentSchema,
});

export type NcaResults = z.output<typeof ncaResults>;
export type NcaCaseResult = z.output<typeof caseResult>;

/** Writes `results` into `folder`, named by start time and platform, and returns the file's path. */
export function writeNcaResults(folder: string, results: NcaResults): Promise<string> {
  const { os, machine } = results.environment;
  return writeResultsFile(folder, results.startedAt, [os.platform, machine.arch], results);
}

/** Every results file (`*.json`) in `folder`, oldest first. Fails naming a file it cannot read. */
export function readNcaResults(folder: string): Promise<NcaResults[]> {
  return readResultsFiles(folder, ncaResults, "an NCA validation results file");
}

/** Whether the case ran, compared something, and every comparison is within its tolerance. */
export function ncaCaseWithin(result: NcaCaseResult): boolean {
  return (
    result.status === "succeeded" &&
    result.comparisons.length > 0 &&
    result.comparisons.every((c) => c.within)
  );
}

/** Whether every case ran and every comparison is within its tolerance. */
export function allNcaWithin(results: readonly NcaCaseResult[]): boolean {
  return results.every(ncaCaseWithin);
}

/** One parameter across a case's subjects (or several cases'): how many were within, and the largest difference. */
export interface ParameterSummary {
  readonly parameter: string;
  readonly exact: boolean;
  readonly compared: number;
  readonly within: number;
  /** The largest relative difference; null when no subject had both values. */
  readonly largest: number | null;
}

/** Per parameter, in the order first seen. */
export function byParameter(comparisons: readonly NcaComparison[]): ParameterSummary[] {
  const summaries = new Map<string, ParameterSummary>();
  for (const c of comparisons) {
    const before = summaries.get(c.parameter) ?? {
      parameter: c.parameter,
      exact: c.exact,
      compared: 0,
      within: 0,
      largest: null,
    };
    summaries.set(c.parameter, {
      ...before,
      compared: before.compared + 1,
      within: before.within + (c.within ? 1 : 0),
      largest:
        c.difference === null
          ? before.largest
          : Math.max(before.largest ?? c.difference, c.difference),
    });
  }
  return [...summaries.values()];
}
