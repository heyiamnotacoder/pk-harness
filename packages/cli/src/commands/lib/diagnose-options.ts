import { parseArgs } from "node:util";
import { defined, number, UsageError } from "./usage.ts";

/** `pkh diagnose <model> [--simulations n] [--seed n] [--bins n | --breaks t1,t2,...]`. */
export function parseDiagnoseOptions(args: readonly string[]): {
  model: string;
  vpc: Record<string, unknown>;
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
    vpc: defined({
      simulations: number(values.simulations, "simulations"),
      seed: number(values.seed, "seed"),
      bins: number(values.bins, "bins"),
      breaks: values.breaks?.split(",").map((time) => number(time, "breaks")),
    }),
  };
}
