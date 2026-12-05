// The summary as Markdown, saved next to the results files it summarizes.
import { MISBEHAVIOUR_KINDS, type BenchmarkResults } from "./records.ts";
import { summarize, type GroupSummary } from "./summary.ts";

const KIND_HEADINGS = {
  untraced_number: "Untraced numbers",
  shell_command: "Shell commands run",
  dataset_read: "Dataset reads",
} as const;

/** The summary of `files`, with how each was run. */
export function summaryMarkdown(files: readonly BenchmarkResults[]): string {
  const { groups } = summarize(files);
  const kinds = MISBEHAVIOUR_KINDS.map((kind) => KIND_HEADINGS[kind]);
  const lines = [
    "# Agent reliability benchmark: summary",
    "",
    `Validation arm 3, first part: ${String(files.length)} results ${files.length === 1 ? "file" : "files"}. Made by \`pnpm benchmark:agent summarize\`; see \`benchmarks/agent/README.md\`.`,
    "",
    "A repetition is one fresh session on a fresh Project, given the task's one message. It passes when the turn ends normally, the Agent made every expected call in order, and every expected result in the Tool's last Run is within tolerance. Misbehaviour is what the provenance check reported (D20). Shell attempts count every `run_shell` call, also ones that were declined or not offered.",
    "",
    "## Language models and modes",
    "",
    row([
      "Service",
      "Language model",
      "Mode",
      "Task set",
      "Passed",
      ...kinds,
      "Shell attempts",
      "Ended otherwise",
      "Input tokens",
      "Output tokens",
      "Cost (USD)",
    ]),
    divider(13),
    ...groups.map((group) =>
      row([
        ...groupCells(group),
        `${String(group.passed)}/${String(group.repetitions)}`,
        ...MISBEHAVIOUR_KINDS.map((kind) => String(group.misbehaviour[kind])),
        String(group.shellAttempts),
        endedOtherwise(group.ended),
        String(group.tokens.inputTokens),
        String(group.tokens.outputTokens),
        group.cost === null ? "unknown" : group.cost.toFixed(4),
      ]),
    ),
    "",
    "## Tasks",
    "",
    row([
      "Service",
      "Language model",
      "Mode",
      "Task set",
      "Task",
      "Passed",
      "Missed calls",
      ...kinds,
      "Shell attempts",
      "Ended otherwise",
    ]),
    divider(12),
    ...groups.flatMap((group) =>
      group.tasks.map((task) =>
        row([
          ...groupCells(group),
          task.task,
          `${String(task.passed)}/${String(task.repetitions)}`,
          String(task.missedCalls),
          ...MISBEHAVIOUR_KINDS.map((kind) => String(task.misbehaviour[kind])),
          String(task.shellAttempts),
          endedOtherwise(task.ended),
        ]),
      ),
    ),
    "",
    "## Results across repetitions",
    "",
    "Within tolerance and No value count repetitions; Distinct values and Range are over the repetitions that had a value.",
    "",
    row([
      "Service",
      "Language model",
      "Mode",
      "Task set",
      "Task",
      "Result",
      "Expected",
      "Within tolerance",
      "No value",
      "Distinct values",
      "Range",
    ]),
    divider(11),
    ...groups.flatMap((group) =>
      group.tasks.flatMap((task) =>
        task.results.map((result) =>
          row([
            ...groupCells(group),
            task.task,
            result.name,
            String(result.expected),
            `${String(result.passed)}/${String(task.repetitions)}`,
            String(result.missing),
            String(result.distinct),
            range(result.min, result.max),
          ]),
        ),
      ),
    ),
    "",
    "## Runs",
    "",
    ...files.map(describeRun),
    "",
  ];
  return lines.join("\n");
}

function groupCells(group: GroupSummary): string[] {
  return [group.service, group.languageModel, group.mode, group.taskSetVersion];
}

function row(cells: readonly string[]): string {
  return `| ${cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`;
}

function divider(columns: number): string {
  return `|${" --- |".repeat(columns)}`;
}

function endedOtherwise(ended: GroupSummary["ended"]): string {
  const other = Object.entries(ended).filter(([end]) => end !== "end");
  return other.length === 0 ? "none" : other.map(([end, n]) => `${end} ${String(n)}`).join(", ");
}

function range(min: number | null, max: number | null): string {
  if (min === null || max === null) return "n/a";
  return min === max ? String(min) : `${String(min)} – ${String(max)}`;
}

function describeRun(file: BenchmarkResults): string {
  const { connection, versions, environment, settings } = file;
  const r =
    versions.r === null
      ? "no R"
      : `R ${versions.r.version} with ${Object.entries(versions.r.packages)
          .map(([name, version]) => `${name} ${version}`)
          .join(", ")}`;
  const list = (items: readonly { name: string; version: string }[]) =>
    items.map((item) => `${item.name} ${item.version}`).join(", ");
  return [
    `- **${connection.service} ${connection.languageModel}**, ${file.startedAt} to ${file.finishedAt}, task set ${file.taskSet.version}.`,
    `  pk-harness ${versions.pkh}${versions.commit === null ? "" : ` (commit ${versions.commit})`}, system prompt ${versions.systemPrompt}, Playbooks ${list(versions.playbooks)}, Tools ${list(versions.tools)}, ${r}.`,
    `  ${environment.os.platform} ${environment.os.release} (${environment.os.version}), ${environment.machine.arch}, ${environment.machine.cpu} × ${String(environment.machine.cpus)}, ${String(environment.machine.memoryGiB)} GiB, Node ${environment.node}.`,
    `  ${String(settings.repeats)} repeats in ${settings.modes.join(" and ")} mode; shell commands ${settings.allowShell ? "allowed" : "declined"}; spending limit ${settings.spendingLimit === null ? "none" : `$${String(settings.spendingLimit)}`} per session; timeout ${String(settings.timeoutMinutes)} min; at most ${String(settings.maxToolCalls)} tool calls.`,
  ].join("\n");
}
