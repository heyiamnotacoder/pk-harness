// The Project State summary that replaces earlier turns when the conversation
// is compacted (D31): built from the Project's records, never from the turns.
import {
  readDatasetOrigin,
  readModelHistory,
  type ModelHistory,
  type ModelHistoryNode,
  type ProjectReader,
  type RunRecord,
  type ToolRegistry,
} from "@pkh/core";
import type { PlaybookRead } from "../../playbooks/index.ts";
import { runForAgent } from "../../policy/index.ts";

export interface ProjectStateOptions {
  readonly project: ProjectReader;
  /** The Tools whose `agentView` decides what of each Run the Agent sees. */
  readonly tools: ToolRegistry;
  /** The Playbooks the Agent read in the session, which it may read again. */
  readonly playbooksRead: readonly PlaybookRead[];
  /** The transcript that keeps the replaced turns. */
  readonly transcriptId: string;
}

/** At most this many Runs are listed, the latest ones. */
const LISTED_RUNS = 100;

/** The latest this many Models are listed in the Model History, besides the Current Model's line. */
const LISTED_MODELS = 100;

/** The Tool whose Runs hold a Model's Diagnostic Summary, naming the Model in their input's `model`. */
const DIAGNOSIS_TOOL = "diagnose-model";

/**
 * The Project State: the Dataset's Origin, the Runs with their summaries, and
 * the latest succeeded Run of each Tool as the Agent sees it (its `agentView`,
 * through the data boundary), so its results can still be quoted, and for
 * model building the Current Model, the Model History and the Current Model's
 * latest Diagnostic Summary. Only what the Agent may be shown goes in.
 */
export async function projectState(options: ProjectStateOptions): Promise<string> {
  const { project, tools, playbooksRead, transcriptId } = options;
  const origin = await readDatasetOrigin(project);
  const runs = await project.listRuns();
  const listed = runs.slice(-LISTED_RUNS);

  const latest = new Map<string, RunRecord>();
  for (const run of runs) {
    if (run.status === "succeeded" && tools.get(run.tool.name) !== undefined) {
      latest.set(run.tool.name, run);
    }
  }
  const models = modelSection(await readModelHistory(project), runs, tools);
  const results = [...latest.values()]
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((run) => `- Run ${run.id} ${run.tool.name}: ${JSON.stringify(runForAgent(run, tools))}`);

  return [
    "Project State, built by pk-harness from this Project's records. It replaces the earlier turns of this conversation, which are kept in its transcript " +
      `${transcriptId}. Quote results from here or from new Tool calls.`,
    "",
    origin === null ? "Dataset: none imported yet." : `Dataset: imported, Origin "${origin}".`,
    "",
    runs.length === 0
      ? "Runs: none yet."
      : `Runs, oldest first${runs.length > listed.length ? ` (the latest ${String(listed.length)} of ${String(runs.length)})` : ""}:`,
    ...listed.map((run) => `- ${runLine(run)}`),
    ...(results.length === 0
      ? []
      : ["", "Latest result of each Tool, as you are allowed to see it:", ...results]),
    ...models,
    "",
    playbooksRead.length === 0
      ? "Playbooks read: none."
      : `Playbooks read: ${playbooksRead.map(({ name, version }) => `${name} ${version}`).join(", ")}. Read them again with read_playbook before following them.`,
  ].join("\n");
}

function runLine(run: RunRecord): string {
  const outcome =
    run.status === "failed"
      ? `failed: ${run.error?.message ?? run.summary}`
      : `succeeded: ${run.summary}`;
  return `Run ${run.id} ${run.tool.name} (${run.tool.version}), ${outcome}`;
}

/**
 * The Current Model, the Model History as an indented tree, and the latest
 * Diagnostic Summary of the Current Model; nothing before the first fit.
 */
function modelSection(
  history: ModelHistory,
  runs: readonly RunRecord[],
  tools: ToolRegistry,
): string[] {
  if (history.models.length === 0) return [];
  const { current } = history;
  const lines = flatten(history.roots, 0, null);
  // The latest Models, and the Current Model with the Models it was derived from.
  const kept = new Set(history.models.slice(-LISTED_MODELS).map((node) => node.reference));
  const parents = new Map(lines.map(({ node, parent }) => [node.reference, parent]));
  for (let model = current?.model ?? null; model !== null; model = parents.get(model) ?? null) {
    kept.add(model);
  }
  const listed = lines.filter(({ node }) => kept.has(node.reference));
  const more = lines.length - listed.length;
  const diagnosis =
    current === null
      ? undefined
      : runs.findLast(
          (run) =>
            run.status === "succeeded" &&
            run.tool.name === DIAGNOSIS_TOOL &&
            tools.get(run.tool.name) !== undefined &&
            inputModel(run) === current.model,
        );
  return [
    "",
    current === null
      ? "Current Model: none chosen yet (select-model chooses one)."
      : `Current Model: ${current.model}, chosen in Run ${current.run} because: ${current.reason}`,
    "",
    "Model History, each Model under the one it was derived from (OFV: objective function value):",
    ...listed.map(({ node, depth }) => `${"  ".repeat(depth)}- ${modelLine(node, current?.model)}`),
    ...(more > 0
      ? [
          `(${String(more)} earlier Models not listed; the list keeps the latest and the Current Model's line.)`,
        ]
      : []),
    ...(current === null
      ? []
      : [
          "",
          diagnosis === undefined
            ? "Diagnostic Summary of the Current Model: none yet."
            : `Latest Diagnostic Summary of the Current Model, Run ${diagnosis.id}: ${JSON.stringify(runForAgent(diagnosis, tools))}`,
        ]),
  ];
}

/** Each node with its depth and its parent's reference, parents before their children. */
function flatten(
  nodes: readonly ModelHistoryNode[],
  depth: number,
  parent: string | null,
): { node: ModelHistoryNode; depth: number; parent: string | null }[] {
  return nodes.flatMap((node) => [
    { node, depth, parent },
    ...flatten(node.children, depth + 1, node.reference),
  ]);
}

function modelLine(node: ModelHistoryNode, current: string | undefined): string {
  const basis = node.unknownBasis
    ? ` (derived from ${node.basedOn ?? "?"}, not a fitted Model)`
    : "";
  const fitted = node.fittedModel;
  if (fitted === null)
    return `${node.reference} failed: ${node.error ?? "no reason recorded"}${basis}`;
  const name = fitted.label === null ? "" : ` "${fitted.label}"`;
  const value = (label: string, number: number | null) =>
    `${label} ${number === null ? "none" : String(number)}`;
  const values = [
    value("OFV", fitted.objectiveFunction),
    value("AIC", fitted.aic),
    value("BIC", fitted.bic),
    `${String(fitted.estimatedParameters)} estimated parameters`,
    `${fitted.estimation.method}${fitted.blq === null ? "" : `, BLQ ${fitted.blq}`}`,
  ];
  const flags = [
    ...(fitted.custom ? ["Custom Model"] : []),
    ...(node.reference === current ? ["CURRENT"] : []),
  ];
  const flagged = flags.length === 0 ? "" : ` [${flags.join(", ")}]`;
  return `${node.reference}${name}${flagged}: ${fitted.description} ${values.join(", ")}${basis}`;
}

/** The Model a Run's input names in `model`, if any. */
function inputModel(run: RunRecord): unknown {
  const input = run.input;
  return typeof input === "object" && input !== null && "model" in input ? input.model : undefined;
}
