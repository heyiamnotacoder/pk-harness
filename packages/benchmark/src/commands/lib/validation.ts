// `pnpm benchmark:validation`: argument parsing and wiring only. Reading the
// saved results and writing the report live in the validation module.
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readValidationInputs, validationMarkdown } from "../../validation/index.ts";
import { exitCode, REPOSITORY, usage, type BenchmarkIo } from "./arguments.ts";

const BENCHMARKS = join(REPOSITORY, "benchmarks");

const HELP = `The validation report (V1-2): the paper's four validation arms and the
response-time benchmark, from the results saved under benchmarks/. Runs no R.

pnpm benchmark:validation [options]
  --out <file>   Default: benchmarks/VALIDATION.md.
`;

/** Writes the report; returns the exit code. */
export function validationCli(args: readonly string[], io: BenchmarkIo): Promise<number> {
  return exitCode(io, HELP, () => run(args, io));
}

async function run(args: readonly string[], io: BenchmarkIo): Promise<number> {
  const { values } = usage(() =>
    parseArgs({
      args: [...args],
      options: { out: { type: "string" }, help: { type: "boolean", default: false } },
    }),
  );
  if (values.help) {
    io.stdout(HELP);
    return 0;
  }
  const out =
    values.out === undefined ? join(BENCHMARKS, "VALIDATION.md") : resolve(io.cwd, values.out);
  await writeFile(out, validationMarkdown(await readValidationInputs(BENCHMARKS)));
  io.stdout(`Report: ${out}\n`);
  return 0;
}
