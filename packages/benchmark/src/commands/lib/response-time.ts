// `pnpm benchmark:response-time`: argument parsing and wiring only. The
// timing protocol, results file and summary live in the response-time module.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createRunner, pkhVersion, tools } from "@pkh/core";
import { environment, repositoryCommit } from "../../machine/index.ts";
import {
  BENCHMARK_DATASETS,
  measureResponseTimes,
  readResponseTimes,
  RESPONSE_TIME_FORMAT,
  responseTimeMarkdown,
  TARGET_SECONDS,
  writeResponseTimes,
  type ResponseTimeResults,
} from "../../response-time/index.ts";
import {
  exitCode,
  REPOSITORY,
  usage,
  UsageError,
  wholeNumber,
  type BenchmarkIo,
} from "./arguments.ts";

const DEFAULT_RESULTS = join(REPOSITORY, "benchmarks", "response-time", "results");
const SUMMARY_FILE = "summary.md";

const HELP = `NCA response-time benchmark (issue #12, D25). See benchmarks/response-time/README.md.

pnpm benchmark:response-time [options]
  Times cold, background and warm NCA on each Dataset and saves the results and summary.
  --repeats <n>        Timed samples per Dataset and mode (default 10).
  --datasets <list>    ${BENCHMARK_DATASETS.map((d) => d.name).join(", ")} (default: all), comma-separated.
  --out <folder>       Default: benchmarks/response-time/results.
`;

/** Runs the benchmark; returns the exit code. */
export function responseTimeCli(args: readonly string[], io: BenchmarkIo): Promise<number> {
  return exitCode(io, HELP, () => run(args, io));
}

async function run(args: readonly string[], io: BenchmarkIo): Promise<number> {
  const { values } = usage(() =>
    parseArgs({
      args: [...args],
      options: {
        repeats: { type: "string", default: "10" },
        datasets: { type: "string" },
        out: { type: "string" },
        help: { type: "boolean", default: false },
      },
    }),
  );
  if (values.help) {
    io.stdout(HELP);
    return 0;
  }
  const repeats = wholeNumber("--repeats", values.repeats);
  const names = values.datasets?.split(",").map((name) => name.trim());
  const unknown = names?.filter((name) => !BENCHMARK_DATASETS.some((d) => d.name === name)) ?? [];
  if (unknown.length > 0) throw new UsageError(`Unknown Dataset: ${unknown.join(", ")}.`);
  const datasets = BENCHMARK_DATASETS.filter((d) => names?.includes(d.name) ?? true);
  const out = values.out === undefined ? DEFAULT_RESULTS : resolve(io.cwd, values.out);

  io.stdout(
    `NCA response times: ${String(repeats)} cold, background and warm samples each on ${datasets.map((d) => d.name).join(", ")}.\n`,
  );
  const startedAt = new Date().toISOString();
  const workspace = await mkdtemp(join(tmpdir(), "pkh-response-time-"));
  let measured;
  try {
    measured = await measureResponseTimes({
      datasets,
      repeats,
      root: REPOSITORY,
      workspace,
      createRunner: (kind) => createRunner({ r: { warm: kind === "warm" } }),
      onSample: (dataset, mode, ms) => {
        io.stdout(`${dataset} ${mode}: ${(ms / 1000).toFixed(2)} s\n`);
      },
    });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }

  const results: ResponseTimeResults = {
    format: RESPONSE_TIME_FORMAT,
    startedAt,
    finishedAt: new Date().toISOString(),
    targetSeconds: TARGET_SECONDS,
    settings: { repeats },
    datasets: measured.datasets,
    measurements: measured.measurements,
    versions: {
      pkh: pkhVersion,
      commit: await repositoryCommit(REPOSITORY),
      nca: tools.get("nca")?.version ?? "unknown",
      r: measured.r,
    },
    environment: environment(),
  };
  const file = await writeResponseTimes(out, results);
  const summary = join(out, SUMMARY_FILE);
  await writeFile(summary, responseTimeMarkdown(await readResponseTimes(out)));
  io.stdout(`Results: ${file}\nSummary: ${summary}\n`);
  return 0;
}
