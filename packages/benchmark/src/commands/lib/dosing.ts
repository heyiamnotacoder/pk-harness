// `pnpm benchmark:dosing`: argument parsing and wiring only. The cases, the
// judgement, the results file and the summary live in the dosing module.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createRunner, loadLibrary, LIBRARY_FOLDER, pkhVersion, tools } from "@pkh/core";
import {
  agrees,
  allAgree,
  DOSING_FORMAT,
  dosingMarkdown,
  loadDosingCases,
  runDosingValidation,
  writeDosingResults,
  type DosingResults,
} from "../../dosing/index.ts";
import { environment, repositoryCommit } from "../../machine/index.ts";
import { exitCode, REPOSITORY, usage, UsageError, type BenchmarkIo } from "./arguments.ts";

const DEFAULT_CASES = join(REPOSITORY, "benchmarks", "dosing", "cases.json");
const DEFAULT_RESULTS = join(REPOSITORY, "benchmarks", "dosing", "results");
const SUMMARY_FILE = "summary.md";

const HELP = `Dose individualization validation, validation arm 4 (M5-5). See benchmarks/dosing/README.md.

pnpm benchmark:dosing [options]
  Runs each case's individualize-dose input on the repository's library, judges
  the Dosing Ranges and exposures against the source papers, and saves the
  results and summary. Exits 1 when a Run fails or a check disagrees with its paper:
  outside its tolerance, or within it although the case explains a difference.
  --cases <list>       Case ids, comma-separated (default: all).
  --file <cases.json>  Default: benchmarks/dosing/cases.json.
  --out <folder>       Default: benchmarks/dosing/results.
`;

/** Runs the validation; returns the exit code. */
export function dosingCli(args: readonly string[], io: BenchmarkIo): Promise<number> {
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
  const cases = await loadDosingCases(
    values.file === undefined ? DEFAULT_CASES : resolve(io.cwd, values.file),
  );
  const only = values.cases?.split(",").map((id) => id.trim());
  const unknown = only?.filter((id) => !cases.cases.some((c) => c.id === id)) ?? [];
  if (unknown.length > 0) throw new UsageError(`Unknown case: ${unknown.join(", ")}.`);
  const out = values.out === undefined ? DEFAULT_RESULTS : resolve(io.cwd, values.out);

  const startedAt = new Date().toISOString();
  const library = await loadLibrary(LIBRARY_FOLDER);
  const workspace = await mkdtemp(join(tmpdir(), "pkh-dosing-"));
  const runner = createRunner({ library: LIBRARY_FOLDER });
  let validated;
  try {
    validated = await runDosingValidation({
      cases,
      ...(only === undefined ? {} : { only }),
      library,
      workspace,
      runner,
      onCase: (result) => {
        const disagree = result.comparisons.filter((c) => !agrees(c)).map((c) => c.check);
        const explained = result.comparisons.filter((c) => c.explained !== null).length;
        io.stdout(
          result.status === "failed"
            ? `${result.id}: failed. ${result.error ?? ""}\n`
            : `${result.id}: ${String(result.comparisons.length - disagree.length)} of ${String(result.comparisons.length)} agree${explained === 0 ? "" : ` (${String(explained)} by an explained difference)`}${disagree.length === 0 ? "" : `; not: ${disagree.join(", ")}`} (${(result.seconds ?? 0).toFixed(1)} s).\n`,
        );
      },
    });
  } finally {
    await runner.close();
    await rm(workspace, { recursive: true, force: true });
  }

  const results: DosingResults = {
    format: DOSING_FORMAT,
    startedAt,
    finishedAt: new Date().toISOString(),
    cases: {
      version: cases.version,
      file: relative(REPOSITORY, cases.file),
      sources: { ...cases.sources },
      tolerances: { ...cases.tolerances },
    },
    library: library.fingerprint,
    results: validated.results,
    versions: {
      pkh: pkhVersion,
      commit: await repositoryCommit(REPOSITORY),
      individualizeDose: tools.get("individualize-dose")?.version ?? "unknown",
      r: validated.r,
    },
    environment: environment(),
  };
  const file = await writeDosingResults(out, results);
  const summary = join(out, SUMMARY_FILE);
  await writeFile(summary, dosingMarkdown(results));
  io.stdout(`Results: ${file}\nSummary: ${summary}\n`);
  return allAgree(results.results) ? 0 : 1;
}
