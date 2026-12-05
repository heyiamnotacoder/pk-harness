// The Project State summary that replaces earlier turns when the conversation
// is compacted (D31): built from the Project's records, never from the turns.
import {
  readDatasetOrigin,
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

/**
 * The Project State: the Dataset's Origin, the Runs with their summaries, and
 * the latest succeeded Run of each Tool as the Agent sees it (its `agentView`,
 * through the data boundary), so its results can still be quoted. Only what
 * the Agent may be shown goes in.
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
    "",
    playbooksRead.length === 0
      ? "Playbooks read: none."
      : `Playbooks read: ${playbooksRead.map(({ name, version }) => `${name} ${version}`).join(", ")}. Read them again with read_playbook before following them.`,
  ].join("\n");
}

function runLine(run: RunRecord): string {
  const status =
    run.status === "failed" ? `failed: ${run.error?.message ?? run.summary}` : run.summary;
  return `Run ${run.id} ${run.tool.name} (${run.tool.version}), ${run.status === "failed" ? status : `succeeded: ${status}`}`;
}
