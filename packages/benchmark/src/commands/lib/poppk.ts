// `pnpm benchmark:poppk`: argument parsing and wiring only. The cases, the
// comparison, the results file and the summary live in the poppk module.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createRunner, pkhVersion, tools } from "@pkh/core";
import { environment, repositoryCommit } from "../../machine/index.ts";
import {
  allWithin,
  loadValidationCases,
  POPPK_FORMAT,
  popPkMarkdown,
  runValidation,
  writePopPkResults,
  type PopPkResults,
} from "../../poppk/index.ts";
import { exitCode, REPOSITORY, usage, UsageError, type BenchmarkIo } from "./arguments.ts";

const DEFAULT_CASES = join(REPOSITORY, "benchmarks", "poppk", "cases.json");
const DEFAULT_RESULTS = join(REPOSITORY, "benchmarks", "poppk", "results");
const SUMMARY_FILE = "summary.md";

const HELP = `Population PK validation, validation arm 2 (M3-7). See benchmarks/poppk/README.md.

pnpm benchmark:poppk [options]
  Fits each case's Dataset with fit-model, compares the estimates with the case's
  reference values, and saves the results and summary. Exits 1 when a fit fails
  or a value is outside its tolerance.
  --cases <list>       Case ids, comma-separated (default: all).
  --file <cases.json>  Default: benchmarks/poppk/cases.json.
  --out <folder>       Default: benchmarks/poppk/results.
`;

/** Runs the validation; returns the exit code. */
export function popPkCli(args: readonly string[], io: BenchmarkIo): Promise<number> {
  return exitCode(io, HELP, () => run(args, io));
}

async function run(args: readonly string[], io: BenchmarkIo): Promise<number> {
  const { values } = usage(() =>
    parseArgs({
      args: [...args],
      options: {
        cases: { type: "string" },
        file: { type: "string" },
        out: { type: "string" },
        help: { type: "boolean", default: false },
      },
    }),
  );
  if (values.help) {
    io.stdout(HELP);
    return 0;
  }
  const cases = await loadValidationCases(
    values.file === undefined ? DEFAULT_CASES : resolve(io.cwd, values.file),
  );
  const only = values.cases?.split(",").map((id) => id.trim());
  const unknown = only?.filter((id) => !cases.cases.some((c) => c.id === id)) ?? [];
  if (unknown.length > 0) throw new UsageError(`Unknown case: ${unknown.join(", ")}.`);
  const out = values.out === undefined ? DEFAULT_RESULTS : resolve(io.cwd, values.out);

  const startedAt = new Date().toISOString();
  const workspace = await mkdtemp(join(tmpdir(), "pkh-poppk-"));
  const runner = createRunner();
  let validated;
  try {
    validated = await runValidation({
      cases,
      ...(only === undefined ? {} : { only }),
      root: REPOSITORY,
      workspace,
      runner,
      onCase: (result) => {
        const outside = result.comparisons.filter((c) => !c.within).map((c) => c.quantity);
        io.stdout(
          result.status === "failed"
            ? `${result.id}: failed. ${result.error ?? ""}\n`
            : `${result.id}: ${String(result.comparisons.length - outside.length)} of ${String(result.comparisons.length)} within tolerance${outside.length === 0 ? "" : `; outside: ${outside.join(", ")}`} (${(result.seconds ?? 0).toFixed(1)} s).\n`,
        );
      },
    });
  } finally {
    await runner.close();
    await rm(workspace, { recursive: true, force: true });
  }

  const results: PopPkResults = {
    format: POPPK_FORMAT,
    startedAt,
    finishedAt: new Date().toISOString(),
    cases: {
      version: cases.version,
      file: relative(REPOSITORY, cases.file),
      sources: { ...cases.sources },
      tolerances: { ...cases.tolerances },
    },
    results: validated.results,
    versions: {
      pkh: pkhVersion,
      commit: await repositoryCommit(REPOSITORY),
      fitModel: tools.get("fit-model")?.version ?? "unknown",
      r: validated.r,
    },
    environment: environment(),
  };
  const file = await writePopPkResults(out, results);
  const summary = join(out, SUMMARY_FILE);
  await writeFile(summary, popPkMarkdown(results));
  io.stdout(`Results: ${file}\nSummary: ${summary}\n`);
  return allWithin(results.results) ? 0 : 1;
}
