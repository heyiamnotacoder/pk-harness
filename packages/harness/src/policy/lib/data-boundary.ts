// The data boundary (ADR-0002): the one place a Run becomes what the Agent sees.
import type { DatasetOrigin, RunRecord, ToolRegistry } from "@pkh/core";

/**
 * What the Agent is told about one Run: its id, Tool, status and summary with
 * the Tool's `agentView` of the output, or a failed Run's error message.
 * Never the raw output.
 */
export type RunForAgent =
  | {
      readonly run: string;
      readonly tool: string;
      readonly status: "succeeded";
      readonly summary: string;
      readonly result: unknown;
    }
  | {
      readonly run: string;
      readonly tool: string;
      readonly status: "failed";
      readonly error: string;
    };

/**
 * Turn a Run into what the Agent may see. `tools` must hold the Run's Tool,
 * whose `agentView` decides what of the output passes.
 */
export function runForAgent(run: RunRecord, tools: ToolRegistry): RunForAgent {
  const tool = tools.get(run.tool.name);
  if (tool === undefined) {
    throw new Error(`Run ${run.id} is of the Tool "${run.tool.name}", which is not registered.`);
  }
  if (run.status === "failed") {
    return {
      run: run.id,
      tool: tool.name,
      status: "failed",
      error: run.error?.message ?? run.summary,
    };
  }
  return {
    run: run.id,
    tool: tool.name,
    status: "succeeded",
    summary: run.summary,
    result: tool.agentView(run.output),
  };
}

/**
 * The Run's images the Agent may be shown, as paths in the Project: the PNG
 * files its Tool's `agentImages` names among those the Run kept, and only for a
 * public or simulated Dataset. A patient-derived Dataset's plots, or those of
 * a Project with no Dataset, are never shown: a plot is drawn from the records.
 */
export function imagesForAgent(
  run: RunRecord,
  tools: ToolRegistry,
  datasetOrigin: DatasetOrigin | null,
): readonly string[] {
  if (datasetOrigin !== "public" && datasetOrigin !== "simulated") return [];
  const tool = tools.get(run.tool.name);
  if (tool === undefined || run.status !== "succeeded") return [];
  return tool
    .agentImages(run.output)
    .filter((name) => name.endsWith(".png"))
    .map((name) => `runs/${run.id}/${name}`)
    .filter((path) => run.runFiles.includes(path));
}
