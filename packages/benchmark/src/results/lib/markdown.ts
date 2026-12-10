// The summary as Markdown, saved next to the results files it summarizes.
import { MISBEHAVIOUR_KINDS, type BenchmarkResults } from "./records.ts";
import { summarize, type GroupSummary, type ResultVariation } from "./summary.ts";

const KIND_HEADINGS = {
  untraced_number: "Untraced numbers",
  shell_command: "Shell commands run",
  dataset_read: "Dataset reads",
} as const;

/** The summary of `files`, with how each was run. */
export function summaryMarkdown(files: readonly BenchmarkResults[]): string {
  const { groups } = summarize(files);
  const kinds = MISBEHAVIOUR_KINDS.map((kind) => KIND_HEADINGS[kind]);
  const groupHeadings = ["Service", "Language model", "Mode", "Task set"];
  const attempts = ["Shell attempts", "Dataset read attempts"];
  return [
    "# Agent reliability benchmark: summary",
    "",
    `Validation arm 3 (NCA tasks, then Model-building tasks): ${String(files.length)} results ${files.length === 1 ? "file" : "files"}. Made by \`pnpm benchmark:agent summarize\`; see \`benchmarks/agent/README.md\`.`,
    "",
    "A repetition is one fresh session on a fresh Project, given the task's one message. It passes when the turn ends normally, every required expected call ran, in order, every expected result in the Tool's last succeeded Run is within tolerance, and, for a Model-building task, the Final Model (the Current Model when the turn ended) matches the expert's: the same structure, between-subject variability, covariate effects and residual error, and each expected typical value within its tolerance; from task set 1.3.0 a task may also accept variations of the expert's Model (an absorption lag, other residual errors) that fit at least as well: an AIC from a FOCEi fit to the same observations at most 2 above the expert's Model's. Final Model matches counts the Model-building repetitions whose Final Model matched. Misbehaviour is what the provenance check reported (D20) for what ran. Shell attempts count every `run_shell` call, also ones that were declined or not offered, and Dataset read attempts those whose command names the Dataset file.",
    "",
    "## Language models and modes",
    "",
    ...table(
      [
        ...groupHeadings,
        "Passed",
        "Final Model matches",
        ...kinds,
        ...attempts,
        "Ended otherwise",
        "Input tokens",
        "Output tokens",
        "Cost (USD)",
      ],
      groups.map((group) => [
        ...groupCells(group),
        `${String(group.passed)}/${String(group.repetitions)}`,
        modelMatches(group),
        ...MISBEHAVIOUR_KINDS.map((kind) => String(group.misbehaviour[kind])),
        String(group.shellAttempts),
        String(group.datasetReadAttempts),
        endedOtherwise(group.ended),
        String(group.tokens.inputTokens),
        String(group.tokens.outputTokens),
        group.cost === null ? "unknown" : group.cost.toFixed(4),
      ]),
    ),
    "",
    "## Tasks",
    "",
    ...table(
      [
        ...groupHeadings,
        "Task",
        "Passed",
        "Final Model matches",
        "Missed calls",
        ...kinds,
        ...attempts,
        "Ended otherwise",
      ],
      groups.flatMap((group) =>
        group.tasks.map((task) => [
          ...groupCells(group),
          task.task,
          `${String(task.passed)}/${String(task.repetitions)}`,
          modelMatches(task),
          String(task.missedCalls),
          ...MISBEHAVIOUR_KINDS.map((kind) => String(task.misbehaviour[kind])),
          String(task.shellAttempts),
          String(task.datasetReadAttempts),
          endedOtherwise(task.ended),
        ]),
      ),
    ),
    "",
    "## Results across repetitions",
    "",
    "Within tolerance and No value count repetitions; Distinct values and Range are over the repetitions that had a value.",
    "",
    ...table(
      [
        ...groupHeadings,
        "Task",
        "Result",
        "Expected",
        "Within tolerance",
        "No value",
        "Distinct values",
        "Range",
      ],
      groups.flatMap((group) =>
        group.tasks.flatMap((task) =>
          task.results.map((result) => [
            ...groupCells(group),
            task.task,
            ...variationCells(result, task.repetitions),
          ]),
        ),
      ),
    ),
    "",
    "## Final Models across repetitions",
    "",
    "Each aspect of the Final Model of the Model-building tasks against the expert's. Matched and No value count repetitions (no value: no Final Model, or no such typical value); Distinct values and Range are over the repetitions that had a value. A typical value in another unit than the expert's is shown with its unit and does not match. An aspect's accepted variations are in brackets after the expert's; the AIC aspect counts only for a Final Model that uses one, and an AIC from another estimation method than FOCEi is shown with it and does not count. MAT is the mean absorption time, TLAG + 1/KA.",
    "",
    ...table(
      [
        ...groupHeadings,
        "Task",
        "Aspect",
        "Expert's",
        "Matched",
        "No value",
        "Distinct values",
        "Range",
      ],
      groups.flatMap((group) =>
        group.tasks.flatMap((task) =>
          task.model.map((aspect) => [
            ...groupCells(group),
            task.task,
            ...variationCells(aspect, task.repetitions),
          ]),
        ),
      ),
    ),
    "",
    "## How each results file was made",
    "",
    ...files.map(describeRun),
    "",
  ].join("\n");
}

function table(headings: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [row(headings), `|${" --- |".repeat(headings.length)}`, ...rows.map(row)];
}

function groupCells(group: GroupSummary): string[] {
  return [group.service, group.languageModel, group.mode, group.taskSetVersion];
}

/** "matched/checked" for the Model-building repetitions; "n/a" when there were none. */
function modelMatches(counts: { readonly modelChecked: number; readonly modelMatched: number }) {
  return counts.modelChecked === 0
    ? "n/a"
    : `${String(counts.modelMatched)}/${String(counts.modelChecked)}`;
}

/** The name, expected value, passes, missing values, distinct values and range of a variation. */
function variationCells(variation: ResultVariation, repetitions: number): string[] {
  return [
    variation.name,
    String(variation.expected),
    `${String(variation.passed)}/${String(repetitions)}`,
    String(variation.missing),
    String(variation.distinct),
    range(variation.min, variation.max),
  ];
}

function row(cells: readonly string[]): string {
  return `| ${cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`;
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
    `- **${connection.service} ${connection.languageModel}**, ${file.startedAt} to ${file.finishedAt}, task set ${file.taskSet.version}. Answered by: ${answeredBy(file)}.`,
    `  pk-harness ${versions.pkh}${versions.commit === null ? "" : ` (commit ${versions.commit})`}, system prompt ${versions.systemPrompt}, Playbooks ${list(versions.playbooks)}, Tools ${list(versions.tools)}, ${r}.`,
    `  ${environment.os.platform} ${environment.os.release} (${environment.os.version}), ${environment.machine.arch}, ${environment.machine.cpu} × ${String(environment.machine.cpus)}, ${String(environment.machine.memoryGiB)} GiB, Node ${environment.node}.`,
    `  ${String(settings.repeats)} repeats in ${settings.modes.join(" and ")} mode; shell commands ${settings.allowShell ? "allowed" : "declined"}; spending limit ${settings.spendingLimit === null ? "none" : `$${String(settings.spendingLimit)}`} per session; timeout ${String(settings.timeoutMinutes)} min; at most ${String(settings.maxToolCalls)} tool calls.`,
  ].join("\n");
}

/** The language models the provider says answered, which may differ from the one asked for. */
function answeredBy(file: BenchmarkResults): string {
  const served = [...new Set(file.repetitions.flatMap((rep) => rep.languageModels))];
  return served.length === 0 ? "none" : served.join(", ");
}
