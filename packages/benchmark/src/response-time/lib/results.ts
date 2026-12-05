// What a response-time run records: every sample, with the Datasets, the
// target, the versions and the machine. Summaries are computed from the
// samples when read, so the file holds only what was measured.
import { z } from "zod";
import { readResultsFiles, writeResultsFile } from "../../files/index.ts";
import { environmentSchema, rVersionsSchema } from "../../machine/index.ts";

/** Bumped when the file's shape changes. */
export const RESPONSE_TIME_FORMAT = 1;

/**
 * "NCA on a typical study Dataset returns within a few seconds" (milestone 1
 * spec, issue #2, story 50), read as 3 s, decided before the first
 * measurement. A row meets it when its median does.
 */
export const TARGET_SECONDS = 3;

const measurement = z.object({
  dataset: z.string(),
  /**
   * cold: R starts inside the timed call; background: a warm runner's first
   * call, its R started in the background; warm: R was already running.
   */
  mode: z.enum(["cold", "background", "warm"]),
  /** Wall-clock milliseconds of each `runner.run`, in the order taken. */
  samplesMs: z.array(z.number()),
});

const responseTimeResults = z.object({
  format: z.literal(RESPONSE_TIME_FORMAT),
  startedAt: z.string(),
  finishedAt: z.string(),
  targetSeconds: z.number(),
  settings: z.object({ repeats: z.number().int() }),
  datasets: z.array(
    z.object({
      name: z.string(),
      /** Repository-relative. */
      file: z.string(),
      subjects: z.number().int(),
      observations: z.number().int(),
    }),
  ),
  measurements: z.array(measurement),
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

export type ResponseTimeResults = z.output<typeof responseTimeResults>;
export type Measurement = z.output<typeof measurement>;

/** Writes `results` into `folder`, named by start time and platform, and returns the file's path. */
export function writeResponseTimes(folder: string, results: ResponseTimeResults): Promise<string> {
  const { os, machine } = results.environment;
  return writeResultsFile(folder, results.startedAt, [os.platform, machine.arch], results);
}

/** Every results file (`*.json`) in `folder`, oldest first. Fails naming a file it cannot read. */
export function readResponseTimes(folder: string): Promise<ResponseTimeResults[]> {
  return readResultsFiles(folder, responseTimeResults, "a response-time results file");
}
