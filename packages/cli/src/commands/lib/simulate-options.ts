import { parseArgs } from "node:util";
import { defined, number, readJsonFile, UsageError } from "./usage.ts";

/**
 * Turn `pkh simulate REQUEST.json [options]` into the simulate-regimen Tool's
 * input: the Model, Regimens, duration, Exposure Targets, population and
 * uncertainty read from the JSON file, with the seed and time limit given as
 * options in place of the file's. The Tool validates all of it.
 */
export async function parseSimulateOptions(args: readonly string[], cwd: string): Promise<unknown> {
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
      "pkh simulate takes the simulation's JSON file, such as `pkh simulate regimens.json`.",
    );
  }
  const options = defined({
    seed: number(values.seed, "seed", "a whole number"),
    timeLimitMinutes: number(values["time-limit"], "time-limit", "a number of minutes"),
  });
  const request = await readJsonFile(file, cwd, "the path of the simulation's JSON file");
  if (typeof request !== "object" || request === null || Array.isArray(request)) {
    throw new UsageError(
      `${file} must hold one JSON object with the Model, Regimens, duration and Exposure Targets.`,
    );
  }
  return { ...request, ...options };
}
