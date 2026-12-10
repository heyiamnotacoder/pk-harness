// `pnpm benchmark:nca`: argument parsing and wiring only. The cases, the
// comparison, the results file and the summary live in the nca module.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createRunner, pkhVersion, tools } from "@pkh/core";
import { environment, repositoryCommit } from "../../machine/index.ts";
import {
  allNcaWithin,
  loadNcaCases,
  NCA_FORMAT,
  ncaMarkdown,
  runNcaValidation,
  writeNcaResults,
  type NcaResults,
} from "../../nca/index.ts";
import { exitCode, REPOSITORY, usage, UsageError, type BenchmarkIo } from "./arguments.ts";

const DEFAULT_CASES = join(REPOSITORY, "benchmarks", "nca", "cases.json");
const DEFAULT_RESULTS = join(REPOSITORY, "benchmarks", "nca", "results");
const SUMMARY_FILE = "summary.md";

const HELP = `NCA validation, validation arm 1 (V1-2). See benchmarks/nca/README.md.

pnpm benchmark:nca [options]
  Runs the nca Tool on each case's Dataset, compares every subject's results with
  the case's reference table, and saves the results and summary. Exits 1 when an
  NCA fails or a value is outside the tolerance.
  --cases <list>       Case ids, comma-separated (default: all); needs --out.
  --file <cases.json>  Default: benchmarks/nca/cases.json.
  --out <folder>       Default: benchmarks/nca/results.
`;

/** Runs the validation; returns the exit code. */
export function ncaCli(args: readonly string[], io: BenchmarkIo): Promise<number> {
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
  const cases = await loadNcaCases(
    values.file === undefined ? DEFAULT_CASES : resolve(io.cwd, values.file),
  );
  const only = values.cases?.split(",").map((id) => id.trim());
  const unknown = only?.filter((id) => !cases.cases.some((c) => c.id === id)) ?? [];
  if (unknown.length > 0) throw new UsageError(`Unknown case: ${unknown.join(", ")}.`);
  if (only !== undefined && values.out === undefined) {
    // The newest file in the default folder is arm 1's record for the validation report.
    throw new UsageError(
      "Running some cases needs --out, so the record of every case stays newest.",
    );
  }
  const out = values.out === undefined ? DEFAULT_RESULTS : resolve(io.cwd, values.out);

  const startedAt = new Date().toISOString();
  const workspace = await mkdtemp(join(tmpdir(), "pkh-nca-validation-"));
  const runner = createRunner();
  let validated;
  try {
    validated = await runNcaValidation({
      cases,
      ...(only === undefined ? {} : { only }),
      root: REPOSITORY,
      workspace,
      runner,
      onCase: (result) => {
        const outside = result.comparisons.filter((c) => !c.within);
        const named = [...new Set(outside.map((c) => c.parameter))];
        io.stdout(
          result.status === "failed"
            ? `${result.id}: failed. ${result.error ?? ""}\n`
            : `${result.id}: ${String(result.comparisons.length - outside.length)} of ${String(result.comparisons.length)} within tolerance${named.length === 0 ? "" : `; outside: ${named.join(", ")}`} (${(result.seconds ?? 0).toFixed(1)} s).\n`,
        );
      },
    });
  } finally {
    await runner.close();
    await rm(workspace, { recursive: true, force: true });
  }

  const results: NcaResults = {
    format: NCA_FORMAT,
    startedAt,
    finishedAt: new Date().toISOString(),
    cases: {
      version: cases.version,
      file: relative(REPOSITORY, cases.file),
      sources: { ...cases.sources },
      tolerance: { ...cases.tolerance },
    },
    results: validated.results,
    versions: {
      pkh: pkhVersion,
      commit: await repositoryCommit(REPOSITORY),
      nca: tools.get("nca")?.version ?? "unknown",
      r: validated.r,
    },
    environment: environment(),
  };
  const file = await writeNcaResults(out, results);
  const summary = join(out, SUMMARY_FILE);
  await writeFile(summary, ncaMarkdown(results));
  io.stdout(`Results: ${file}\nSummary: ${summary}\n`);
  return allNcaWithin(results.results) ? 0 : 1;
}
