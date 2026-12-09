import { parseArgs } from "node:util";
import { defined, number, readJsonFile, UsageError } from "./usage.ts";

/**
 * Turn `pkh dose PATIENT.json [options]` into the individualize-dose Tool's
 * input: the drug, Published Model, patient, and optionally targets,
 * intervals and uncertainty read from the JSON file, with the seed and time
 * limit given as options in place of the file's. The Tool validates all of it.
 */
export async function parseDoseOptions(args: readonly string[], cwd: string): Promise<unknown> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      seed: { type: "string" },
      "time-limit": { type: "string" },
    },
  });
  const [file, ...extra] = positionals;
  if (file === undefined || extra.length > 0) {
    throw new UsageError(
      "pkh dose takes the patient's JSON file, such as `pkh dose patient.json`.",
    );
  }
  const options = defined({
    seed: number(values.seed, "seed", "a whole number"),
    timeLimitMinutes: number(values["time-limit"], "time-limit", "a number of minutes"),
  });
  const request = await readJsonFile(file, cwd, "the path of the patient's JSON file");
  if (typeof request !== "object" || request === null || Array.isArray(request)) {
    throw new UsageError(
      `${file} must hold one JSON object with the drug, the Published Model and the patient.`,
    );
  }
  return { ...request, ...options };
}
