import { parseArgs } from "node:util";
import { openProject, tools, type RerunReport, type RunRecord } from "@pkh/core";
import { formatOutput, indent, table } from "./format.ts";
import type { CliIo } from "./io.ts";
import { withRunner } from "./run.ts";
import { UsageError } from "./usage.ts";

/** How many differences `pkh rerun` lists before summing up the rest. */
const DIFFERENCES_SHOWN = 20;

/** The one Run id a command takes. */
function runIdOf(command: string, args: readonly string[]): string {
  const { positionals } = parseArgs({ args: [...args], options: {}, allowPositionals: true });
  const [id, ...extra] = positionals;
  if (id === undefined || extra.length > 0) {
    throw new UsageError(`pkh ${command} takes one Run id, such as \`pkh ${command} 3\`.`);
  }
  return id;
}

/** `pkh runs`: every Run in the Project, oldest first. */
export async function listRuns(args: readonly string[], io: CliIo): Promise<number> {
  parseArgs({ args: [...args], options: {} });
  const runs = await (await openProject(io.cwd)).listRuns();
  if (runs.length === 0) {
    io.stdout("This Project has no Runs yet.\n");
    return 0;
  }
  io.stdout(
    `${table(
      ["Run", "Tool", "Status", "Finished", "Summary"],
      runs.map((run) => [run.id, run.tool.name, run.status, run.finishedAt, run.summary]),
    )}\n`,
  );
  return 0;
}

function software(run: RunRecord): string {
  const { pkh, r } = run.versions;
  if (r === null) return `pk-harness ${pkh}`;
  const packages = Object.entries(r.packages).map(([name, version]) => `${name} ${version}`);
  return `pk-harness ${pkh}; R ${r.version} with ${packages.join(", ")}`;
}

/**
 * A succeeded Run's results: formatted when the Tool still has the version
 * that recorded them (the format reads the current output shape), else as
 * the recorded JSON.
 */
function results(run: RunRecord): string {
  if (tools.get(run.tool.name)?.version === run.tool.version) return formatOutput(run);
  return `Output (recorded by ${run.tool.name} ${run.tool.version}):\n${indent(JSON.stringify(run.output, null, 2))}\n`;
}

/** `pkh show <run>`: one Run in full. */
export async function showRun(args: readonly string[], io: CliIo): Promise<number> {
  const run = await (await openProject(io.cwd)).readRun(runIdOf("show", args));
  const lines = [
    `Run ${run.id} ${run.tool.name} ${run.tool.version}, ${run.status}: ${run.summary}`,
    `Started ${run.startedAt}, finished ${run.finishedAt}.`,
    `Software: ${software(run)}.`,
    `Dataset fingerprint: ${run.datasetFingerprint ?? "none"}`,
    `Files written: ${run.files.length === 0 ? "none" : run.files.join(", ")}`,
    ...(run.runFiles.length === 0 ? [] : [`The Run's own files: ${run.runFiles.join(", ")}`]),
    run.script === null
      ? "Standalone R script: none"
      : `Standalone R script: ${run.script} (run it with Rscript to reproduce the R results without pk-harness)`,
    "Input:",
    indent(JSON.stringify(run.input, null, 2)),
  ];
  const result =
    run.status === "failed"
      ? `Error:\n${indent(run.error?.message ?? "unknown error")}\n`
      : results(run);
  io.stdout(`${lines.join("\n")}\n${result === "" ? "" : `\n${result}`}`);
  return 0;
}

/** A value in a difference, as JSON, cut short when long. Numbers keep full precision. */
function shown(value: unknown): string {
  if (value === undefined) return "(none)";
  const json = JSON.stringify(value);
  return json.length > 60 ? `${json.slice(0, 59)}…` : json;
}

function formatRerun(report: RerunReport): string {
  const { run, differences, versionChanges } = report;
  const name = `Run ${run.id} ${run.tool.name}`;
  const parts: string[] = [];
  if (report.matches) {
    parts.push(`${name} reproduced exactly: the same status, output and files.`);
  } else {
    const count =
      differences.length === 1 ? "1 difference" : `${String(differences.length)} differences`;
    parts.push(
      `${name} did not reproduce: ${count}.`,
      table(
        ["Where", "Recorded", "Rerun"],
        differences
          .slice(0, DIFFERENCES_SHOWN)
          .map((d) => [d.path, shown(d.recorded), shown(d.rerun)]),
      ),
    );
    if (differences.length > DIFFERENCES_SHOWN) {
      parts.push(`…and ${String(differences.length - DIFFERENCES_SHOWN)} more.`);
    }
  }
  if (versionChanges.length > 0) {
    const changes = versionChanges.map(
      (c) => `${c.software} ${c.recorded ?? "(not used)"} → ${c.now ?? "(not used)"}`,
    );
    parts.push(`Software changed since the Run: ${changes.join("; ")}.`);
  }
  return `${parts.join("\n")}\n`;
}

/** `pkh rerun <run>`: repeat a Run and say whether it reproduces exactly. Exit code 1 if not. */
export async function rerunRun(args: readonly string[], io: CliIo): Promise<number> {
  const id = runIdOf("rerun", args);
  const report = await withRunner(io, (project, runner, signal) =>
    runner.rerun(project, id, { signal }),
  );
  io.stdout(formatRerun(report));
  return report.matches ? 0 : 1;
}
