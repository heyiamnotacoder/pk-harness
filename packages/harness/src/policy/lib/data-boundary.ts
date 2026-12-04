// The data boundary (ADR-0002): the one place a Run becomes what the Agent sees.
import type { RunRecord, ToolRegistry } from "@pkh/core";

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
