import { parseArgs } from "node:util";
import { UsageError } from "./usage.ts";

/** Read a number option; the Tool checks its range. */
function number(option: string, value: string): number {
  const parsed = value.trim() === "" ? Number.NaN : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new UsageError(`--${option} takes a number; got "${value}".`);
  }
  return parsed;
}

/** `pkh diagnose <model> [--simulations n] [--seed n] [--bins n | --breaks t1,t2,...]`. */
export function parseDiagnoseOptions(args: readonly string[]): {
  model: string;
  vpc: { simulations?: number; seed?: number; bins?: number; breaks?: number[] };
} {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      simulations: { type: "string" },
      seed: { type: "string" },
      bins: { type: "string" },
      breaks: { type: "string" },
    },
    allowPositionals: true,
  });
  const [model, ...extra] = positionals;
  if (model === undefined || extra.length > 0) {
    throw new UsageError(
      "pkh diagnose takes one Model: a fitting Run's id such as `pkh diagnose 0003`, or a Candidate Model such as 0005/two-cmt.",
    );
  }
  return {
    model,
    vpc: {
      ...(values.simulations === undefined
        ? {}
        : { simulations: number("simulations", values.simulations) }),
      ...(values.seed === undefined ? {} : { seed: number("seed", values.seed) }),
      ...(values.bins === undefined ? {} : { bins: number("bins", values.bins) }),
      ...(values.breaks === undefined
        ? {}
        : { breaks: values.breaks.split(",").map((time) => number("breaks", time)) }),
    },
  };
}
