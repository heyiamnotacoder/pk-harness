// What a response-time run records: every sample, with the Datasets, the
// target, the versions and the machine. Summaries are computed from the
// samples when read, so the file holds only what was measured.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { environmentSchema } from "../../machine/index.ts";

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
  /** cold: R starts inside the timed call; warm: R was already running. */
  mode: z.enum(["cold", "warm"]),
  /** Wall-clock milliseconds of each `runner.run`, in the order taken. */
  samplesMs: z.array(z.number()),
});

export const responseTimeResults = z.object({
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
    r: z.object({ version: z.string(), packages: z.record(z.string(), z.string()) }).nullable(),
  }),
  environment: environmentSchema,
});

export type ResponseTimeResults = z.output<typeof responseTimeResults>;
export type Measurement = z.output<typeof measurement>;

/** Writes `results` into `folder`, named by start time and platform, and returns the file's path. */
export async function writeResponseTimes(
  folder: string,
  results: ResponseTimeResults,
): Promise<string> {
  await mkdir(folder, { recursive: true });
  const started = results.startedAt.replace(/\.\d+Z$/, "Z").replaceAll(":", "-");
  const { os, machine } = results.environment;
  const file = join(folder, `${started}-${os.platform}-${machine.arch}.json`);
  await writeFile(file, `${JSON.stringify(results, null, 2)}\n`);
  return file;
}

/** Every results file (`*.json`) in `folder`, oldest first. Fails naming a file it cannot read. */
export async function readResponseTimes(folder: string): Promise<ResponseTimeResults[]> {
  const names = (await readdir(folder)).filter((name) => name.endsWith(".json")).sort();
  const files: ResponseTimeResults[] = [];
  for (const name of names) {
    const path = join(folder, name);
    let json: unknown;
    try {
      json = JSON.parse(await readFile(path, "utf8"));
    } catch (error) {
      throw new Error(`${path} is not valid JSON.`, { cause: error });
    }
    const parsed = responseTimeResults.safeParse(json);
    if (!parsed.success) {
      throw new Error(
        `${path} is not a response-time results file: ${parsed.error.issues
          .slice(0, 3)
          .map((issue) => `${issue.path.join(".") || "(file)"}: ${issue.message}`)
          .join("; ")}`,
      );
    }
    files.push(parsed.data);
  }
  return files;
}
