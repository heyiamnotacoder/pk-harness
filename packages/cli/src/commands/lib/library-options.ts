import { parseArgs } from "node:util";
import { UsageError } from "./usage.ts";

/**
 * Turn `pkh library [drug] [--reproduce]` into the published-models Tool's
 * input: the drug to describe, if any, and whether to reproduce its papers'
 * results in R.
 */
export function parseLibraryOptions(args: readonly string[]): unknown {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { reproduce: { type: "boolean" } },
  });
  const [drug, ...extra] = positionals;
  if (extra.length > 0) {
    throw new UsageError("pkh library takes at most one drug, such as `pkh library vancomycin`.");
  }
  if (values.reproduce === true && drug === undefined) {
    throw new UsageError("--reproduce needs a drug, such as `pkh library vancomycin --reproduce`.");
  }
  return {
    ...(drug === undefined ? {} : { drug }),
    ...(values.reproduce === true ? { reproduce: true } : {}),
  };
}
