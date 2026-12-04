// The data boundary (ADR-0002) and the decision function for requested actions.
import { createToolRegistry, defineTool, type RunRecord } from "@pkh/core";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { decide, runForAgent, type Decision, type RequestedAction } from "../index.ts";

/** A Tool whose output holds a value the Agent must never see. */
const lookup = defineTool({
  name: "lookup",
  description: "Looks something up.",
  version: "1.0.0",
  input: z.object({}),
  output: z.object({ median: z.number(), rows: z.array(z.string()) }),
  execute: () => Promise.reject(new Error("not used")),
  agentView: ({ median }) => ({ median }),
});
const tools = createToolRegistry([lookup]);

function run(overrides: Partial<RunRecord>): RunRecord {
  return {
    id: "0007",
    tool: { name: "lookup", version: "1.0.0" },
    status: "succeeded",
    summary: "Looked up 2 rows",
    startedAt: "2026-12-04T00:00:00.000Z",
    finishedAt: "2026-12-04T00:00:01.000Z",
    input: {},
    versions: { pkh: "0.0.0", r: null },
    datasetFingerprint: null,
    files: [],
    ...overrides,
  };
}

describe("runForAgent", () => {
  test("a succeeded Run is its id, status, summary and agentView, never the raw output", () => {
    const view = runForAgent(
      run({ output: { median: 8.6, rows: ["Jane Doe, MRN 123456"] } }),
      tools,
    );
    expect(view).toEqual({
      run: "0007",
      tool: "lookup",
      status: "succeeded",
      summary: "Looked up 2 rows",
      result: { median: 8.6 },
    });
    expect(JSON.stringify(view)).not.toContain("MRN");
  });

  test("a failed Run is its error message", () => {
    const failed = run({
      status: "failed",
      summary: "R stopped",
      error: { message: "R stopped\nat line 3" },
    });
    expect(runForAgent(failed, tools)).toEqual({
      run: "0007",
      tool: "lookup",
      status: "failed",
      error: "R stopped\nat line 3",
    });
  });

  test("a Run of a Tool the registry does not hold is refused, not passed through", () => {
    expect(() => runForAgent(run({ tool: { name: "gone", version: "1" } }), tools)).toThrow(/gone/);
  });
});

describe("decide", () => {
  const cases: [RequestedAction, Decision["outcome"]][] = [
    [{ kind: "tool", name: "nca" }, "allow"],
    [{ kind: "tool", name: "import-dataset" }, "allow"],
    // No harness action is available yet: read_playbook (M2-6) and run_shell (M2-4) add them.
    [{ kind: "harness_action", name: "run_shell" }, "deny"],
    [{ kind: "harness_action", name: "read_playbook" }, "deny"],
  ];
  test.each(cases)("%o is %s", (action, outcome) => {
    const decision = decide(action);
    expect(decision.outcome).toBe(outcome);
    if (decision.outcome !== "allow") expect(decision.reason).not.toBe("");
  });
});
