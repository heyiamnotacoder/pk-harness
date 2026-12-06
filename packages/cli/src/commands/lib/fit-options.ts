import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { defined, number, UsageError } from "./usage.ts";

/**
 * Turn `pkh fit SPEC.json [options]` into the fit-model Tool's input: the
 * Specification read from its JSON file, and the Tool's other options. The
 * Tool validates both.
 */
export async function parseFitOptions(args: readonly string[], cwd: string): Promise<unknown> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      estimation: { type: "string" },
      seed: { type: "string" },
      blq: { type: "string" },
      "infusion-duration": { type: "string" },
      "based-on": { type: "string" },
      "time-limit": { type: "string" },
    },
  });
  const [file, ...extra] = positionals;
  if (file === undefined || extra.length > 0) {
    throw new UsageError(
      "pkh fit takes the Model Specification's JSON file, such as `pkh fit model.json`.",
    );
  }
  const options = defined({
    estimation: values.estimation,
    seed: number(values.seed, "seed", "a whole number"),
    blq: values.blq,
    infusionDuration: number(
      values["infusion-duration"],
      "infusion-duration",
      "a time in the Dataset's TIME unit",
    ),
    basedOn: values["based-on"],
    timeLimitMinutes: number(values["time-limit"], "time-limit", "a number of minutes"),
  });
  return { model: await readSpecification(file, cwd), ...options };
}

async function readSpecification(file: string, cwd: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(resolve(cwd, file), "utf8");
  } catch {
    throw new UsageError(`Cannot read ${file}: give the path of the Model Specification's file.`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new UsageError(`${file} is not valid JSON.`);
  }
}
