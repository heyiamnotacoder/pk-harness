import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { UsageError } from "./usage.ts";

/** Read a number option such as `--seed 7`; the Tool checks its range. */
function number(option: string, value: string, what: string): number {
  const parsed = value.trim() === "" ? Number.NaN : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new UsageError(`--${option} takes ${what}; got "${value}".`);
  }
  return parsed;
}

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
  const options = {
    ...(values.estimation === undefined ? {} : { estimation: values.estimation }),
    ...(values.seed === undefined ? {} : { seed: number("seed", values.seed, "a whole number") }),
    ...(values.blq === undefined ? {} : { blq: values.blq }),
    ...(values["infusion-duration"] === undefined
      ? {}
      : {
          infusionDuration: number(
            "infusion-duration",
            values["infusion-duration"],
            "a time in the Dataset's TIME unit",
          ),
        }),
    ...(values["based-on"] === undefined ? {} : { basedOn: values["based-on"] }),
    ...(values["time-limit"] === undefined
      ? {}
      : {
          timeLimitMinutes: number("time-limit", values["time-limit"], "a number of minutes"),
        }),
  };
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
