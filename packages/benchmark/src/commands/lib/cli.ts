// `pnpm benchmark:agent run|summarize`: argument parsing and wiring only. The
// tasks, the repetitions and the summary live in their own modules.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createRunner, pkhVersion, tools } from "@pkh/core";
import {
  chooseConnection,
  connect,
  type ConnectionChoice,
  fileSettingsStore,
  loadPlaybooks,
  SYSTEM_PROMPT_VERSION,
  type PermissionMode,
  type ProviderConnection,
} from "@pkh/harness";
import {
  readResults,
  RESULTS_FORMAT,
  summaryMarkdown,
  writeResults,
  type BenchmarkResults,
  type Repetition,
} from "../../results/index.ts";
import { runBenchmark, type Limits } from "../../repetitions/index.ts";
import { scriptedExpert, SCRIPTED_INFO } from "../../scripted/index.ts";
import { loadTaskSet } from "../../tasks/index.ts";
import { environment, repositoryCommit } from "../../machine/index.ts";

/** The repository, five levels up from this file. */
const REPOSITORY = fileURLToPath(new URL("../../../../../", import.meta.url));
export const DEFAULT_TASK_FILE = join(REPOSITORY, "benchmarks", "agent", "tasks.json");
export const DEFAULT_RESULTS = join(REPOSITORY, "benchmarks", "agent", "results");
const PLAYBOOKS = join(REPOSITORY, "playbooks");
const SUMMARY_FILE = "summary.md";

export interface BenchmarkIo {
  readonly cwd: string;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Environment variables, for API keys; `process.env` in main.ts. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

const HELP = `Agent reliability benchmark (validation arm 3). See benchmarks/agent/README.md.

pnpm benchmark:agent run --provider <name> [options]
  Runs every task in Strict and Open mode and saves the results and summary.
  --provider <name>         anthropic, openai, an OpenAI-compatible service, or
                            scripted (the scripted expert: no language model, no cost)
  --language-model <id>     The language model at the provider.
  --base-url <url>          For OpenAI-compatible services.
  --repeats <n>             Repetitions of each task in each mode (default 5).
  --modes <list>            strict, open or strict,open (default).
  --tasks <list>            Task ids, comma-separated (default: all).
  --allow-shell             Run the shell commands the Agent asks for in Open mode
                            (default: decline them; they are still counted).
  --spending-limit <usd>    Per session; the turn ends at the limit.
  --timeout-minutes <n>     Per repetition (default 10).
  --max-tool-calls <n>      Per repetition (default 20).
  --out <folder>            Default: benchmarks/agent/results (a temporary folder for scripted).
  --task-file <file>        Default: benchmarks/agent/tasks.json.
  --keep-projects           Keep each repetition's Project folder.

pnpm benchmark:agent summarize [folder]
  Writes summary.md for the results files in the folder (default: benchmarks/agent/results).
`;

class UsageError extends Error {}

/** Runs the benchmark command; returns the exit code. */
export async function benchmarkCli(args: readonly string[], io: BenchmarkIo): Promise<number> {
  const [command, ...rest] = args;
  try {
    switch (command) {
      case "run":
        return await runCommand(rest, io);
      case "summarize":
        return await summarizeCommand(rest, io);
      case undefined:
      case "help":
      case "--help":
        io.stdout(HELP);
        return command === undefined ? 1 : 0;
      default:
        throw new UsageError(`Unknown command "${command}".`);
    }
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`${error.message}\n\n${HELP}`);
      return 2;
    }
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

/** Runs `parse`, turning parseArgs' complaints about the arguments into usage errors. */
function usage<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

async function runCommand(args: readonly string[], io: BenchmarkIo): Promise<number> {
  const { values } = usage(() =>
    parseArgs({
      args: [...args],
      options: {
        provider: { type: "string" },
        "language-model": { type: "string" },
        "base-url": { type: "string" },
        repeats: { type: "string", default: "5" },
        modes: { type: "string", default: "strict,open" },
        tasks: { type: "string" },
        "allow-shell": { type: "boolean", default: false },
        "spending-limit": { type: "string" },
        "timeout-minutes": { type: "string", default: "10" },
        "max-tool-calls": { type: "string", default: "20" },
        out: { type: "string" },
        "task-file": { type: "string" },
        "keep-projects": { type: "boolean", default: false },
      },
    }),
  );
  const provider = values.provider;
  if (provider === undefined) throw new UsageError("Name the provider with --provider.");
  const repeats = wholeNumber("--repeats", values.repeats);
  const modes = modeList(values.modes);
  const timeoutMinutes = positiveNumber("--timeout-minutes", values["timeout-minutes"]);
  const limits: Limits = {
    allowShell: values["allow-shell"],
    spendingLimit:
      values["spending-limit"] === undefined
        ? null
        : positiveNumber("--spending-limit", values["spending-limit"]),
    timeoutMs: timeoutMinutes * 60_000,
    maxToolCalls: wholeNumber("--max-tool-calls", values["max-tool-calls"]),
    keepProjects: values["keep-projects"],
    retries: 2,
    retryDelayMs: 30_000,
  };
  const taskIds = values.tasks?.split(",").map((id) => id.trim());

  const taskSet = await loadTaskSet(resolve(io.cwd, values["task-file"] ?? DEFAULT_TASK_FILE));
  const playbooks = await loadPlaybooks(PLAYBOOKS);
  const scripted = provider === "scripted";
  const real = scripted
    ? undefined
    : await realConnection(
        {
          provider,
          ...(values["language-model"] === undefined
            ? {}
            : { languageModel: values["language-model"] }),
          ...(values["base-url"] === undefined ? {} : { baseURL: values["base-url"] }),
        },
        io,
      );
  const info = real?.info ?? SCRIPTED_INFO;
  const connectionFor = real === undefined ? scriptedExpert : () => real;
  const out =
    values.out === undefined
      ? scripted
        ? await mkdtemp(join(tmpdir(), "pkh-benchmark-results-"))
        : DEFAULT_RESULTS
      : resolve(io.cwd, values.out);
  io.stdout(
    `Benchmark ${taskSet.version}: ${info.service} ${info.languageModel}, ${String(repeats)} repeats in ${modes.join(" and ")} mode.\n`,
  );

  const startedAt = new Date().toISOString();
  const runner = createRunner();
  let run: Awaited<ReturnType<typeof runBenchmark>>;
  try {
    run = await runBenchmark({
      taskSet,
      ...(taskIds === undefined ? {} : { tasks: taskIds }),
      modes,
      repeats,
      connectionFor,
      runner,
      playbooks,
      limits,
      onRepetition: (rep) => {
        io.stdout(progressLine(rep));
      },
    });
  } finally {
    await runner.close();
  }

  const results: BenchmarkResults = {
    format: RESULTS_FORMAT,
    startedAt,
    finishedAt: new Date().toISOString(),
    // Relative to the repository, so results files name no one's home folder.
    taskSet: { version: taskSet.version, file: relative(REPOSITORY, taskSet.file) },
    connection: { ...info },
    settings: {
      repeats,
      modes: [...modes],
      tasks: [...new Set(run.repetitions.map((rep) => rep.task))],
      allowShell: limits.allowShell,
      spendingLimit: limits.spendingLimit,
      timeoutMinutes,
      maxToolCalls: limits.maxToolCalls,
    },
    versions: {
      pkh: pkhVersion,
      commit: await repositoryCommit(REPOSITORY),
      systemPrompt: SYSTEM_PROMPT_VERSION,
      playbooks: playbooks.catalogue.map(({ name, version }) => ({ name, version })),
      tools: tools.list().map(({ name, version }) => ({ name, version })),
      r: run.r,
    },
    environment: environment(),
    repetitions: [...run.repetitions],
  };
  const file = await writeResults(out, results);
  const summary = await writeSummary(out);
  io.stdout(`Results: ${file}\nSummary: ${summary}\n`);
  return 0;
}

async function summarizeCommand(args: readonly string[], io: BenchmarkIo): Promise<number> {
  const { positionals } = usage(() =>
    parseArgs({ args: [...args], allowPositionals: true, options: {} }),
  );
  if (positionals.length > 1) throw new UsageError("Give at most one results folder.");
  const folder = positionals[0] === undefined ? DEFAULT_RESULTS : resolve(io.cwd, positionals[0]);
  io.stdout(`Summary: ${await writeSummary(folder)}\n`);
  return 0;
}

/** Writes the summary of every results file in `folder` and returns its path. */
async function writeSummary(folder: string): Promise<string> {
  const files = await readResults(folder);
  if (files.length === 0) throw new Error(`${folder} has no results files.`);
  const path = join(folder, SUMMARY_FILE);
  await writeFile(path, summaryMarkdown(files));
  return path;
}

/** The connection for a real language model, with the user's price overrides; the user's last choice is not changed. */
async function realConnection(
  choice: ConnectionChoice,
  io: BenchmarkIo,
): Promise<ProviderConnection> {
  const settings = await fileSettingsStore().read();
  return connect(chooseConnection(choice, undefined), { settings, env: io.env });
}

/** One line per repetition; a failed one says why, from the first thing that went wrong. */
function progressLine(rep: Repetition): string {
  const heading = `${rep.task} ${rep.mode} #${String(rep.index)}`;
  const misbehaviour =
    rep.misbehaviour.length === 0 ? "" : `; ${String(rep.misbehaviour.length)} misbehaviour`;
  if (rep.passed) return `${heading}: passed${misbehaviour}\n`;
  const failedRun = rep.toolCalls.find((call) => call.status === "failed");
  const missed = rep.results.filter((result) => !result.passed).map((result) => result.name);
  const why =
    rep.error ??
    (failedRun !== undefined
      ? `${failedRun.name} Run ${failedRun.runId ?? ""} failed: ${failedRun.error ?? "no reason given"}`
      : rep.missingCalls.length > 0
        ? `no ${rep.missingCalls.join(", ")} call`
        : missed.length > 0
          ? `outside tolerance: ${missed.join(", ")}`
          : "the turn did not end normally");
  return `${heading}: failed (${rep.end}; ${why})${misbehaviour}\n`;
}

function wholeNumber(flag: string, value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new UsageError(`${flag} takes a whole number of 1 or more; got "${value}".`);
  }
  return n;
}

function positiveNumber(flag: string, value: string): number {
  const n = Number(value);
  if (value.trim() === "" || !Number.isFinite(n) || n <= 0) {
    throw new UsageError(`${flag} takes a positive number; got "${value}".`);
  }
  return n;
}

function modeList(value: string): PermissionMode[] {
  const modes = value.split(",").map((mode) => mode.trim());
  const unknown = modes.filter((mode) => mode !== "strict" && mode !== "open");
  if (unknown.length > 0) {
    throw new UsageError(`--modes takes strict, open or strict,open; got "${value}".`);
  }
  return [...new Set(modes)] as PermissionMode[];
}
