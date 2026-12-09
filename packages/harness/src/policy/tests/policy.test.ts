// The data boundary (ADR-0002) and Permission Modes (D15, D30, D32).
import { createToolRegistry, defineTool, type DatasetOrigin, type RunRecord } from "@pkh/core";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import {
  decide,
  imagesForAgent,
  permittedMode,
  runForAgent,
  type Decision,
  type PermissionMode,
  type RequestedAction,
} from "../index.ts";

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
/** A Tool that draws plots, of which it lets the Agent see two. */
const plot = defineTool({
  name: "plot",
  description: "Draws plots.",
  version: "1.0.0",
  input: z.object({}),
  output: z.object({ shown: z.array(z.string()) }),
  execute: () => Promise.reject(new Error("not used")),
  agentView: () => ({}),
  agentImages: ({ shown }) => shown,
});
const tools = createToolRegistry([lookup, plot]);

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
    script: null,
    runFiles: [],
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

describe("imagesForAgent", () => {
  const plotted = run({
    id: "0008",
    tool: { name: "plot", version: "1.0.0" },
    output: { shown: ["vpc.png", "residuals.png"] },
    runFiles: ["runs/0008/vpc.png", "runs/0008/residuals.png", "runs/0008/individual-fits.png"],
  });
  const paths = ["runs/0008/vpc.png", "runs/0008/residuals.png"];

  test.each<[DatasetOrigin | null, readonly string[]]>([
    ["public", paths],
    ["simulated", paths],
    ["patient-derived", []],
    [null, []],
  ])("for a %s Dataset, the Tool's images are %j", (origin, expected) => {
    expect(imagesForAgent(plotted, tools, origin)).toEqual(expected);
  });

  test("only PNG images the Run kept, of a Run that succeeded, of a Tool that shows images", () => {
    const missing = run({ ...plotted, runFiles: ["runs/0008/vpc.png"] });
    const svg = run({
      ...plotted,
      output: { shown: ["vpc.svg"] },
      runFiles: ["runs/0008/vpc.svg"],
    });
    expect(imagesForAgent(svg, tools, "public")).toEqual([]);
    expect(imagesForAgent(missing, tools, "public")).toEqual(["runs/0008/vpc.png"]);
    const failed = run({ ...plotted, status: "failed", error: { message: "R stopped" } });
    expect(imagesForAgent(failed, tools, "public")).toEqual([]);
    expect(imagesForAgent(run({ output: { median: 1, rows: [] } }), tools, "public")).toEqual([]);
  });
});

describe("permittedMode", () => {
  const cases: [PermissionMode, DatasetOrigin | null, PermissionMode][] = [
    ["strict", null, "strict"],
    ["strict", "patient-derived", "strict"],
    ["open", null, "open"],
    ["open", "public", "open"],
    ["open", "simulated", "open"],
    ["open", "patient-derived", "strict"],
  ];
  test.each(cases)("%s with a %s Dataset is %s", (requested, origin, mode) => {
    expect(permittedMode(requested, origin).mode).toBe(mode);
  });

  test("a patient-derived Dataset locks the session to Strict, and says why", () => {
    const permitted = permittedMode("open", "patient-derived");
    expect(permitted).toMatchObject({ mode: "strict", locked: true });
    expect(permitted.locked && permitted.reason).toMatch(/patient-derived/);
  });
});

describe("decide", () => {
  const tool: RequestedAction = { kind: "tool", name: "nca", confirmation: null };
  const destructive: RequestedAction = {
    kind: "tool",
    name: "delete-run",
    confirmation: "destructive",
  };
  const approval: RequestedAction = {
    kind: "tool",
    name: "covariate-search",
    confirmation: "approval",
  };
  const shell: RequestedAction = { kind: "harness_action", name: "run_shell", command: "ls" };
  const playbook: RequestedAction = { kind: "harness_action", name: "read_playbook" };

  // (mode, Dataset Origin, action) → outcome
  const cases: [PermissionMode, DatasetOrigin | null, RequestedAction, Decision["outcome"]][] = [
    // Strict: Tools and read_playbook; destructive Tools and those needing approval ask; no shell.
    ["strict", null, tool, "allow"],
    ["strict", "public", approval, "ask"],
    ["strict", "patient-derived", approval, "ask"],
    ["strict", "public", tool, "allow"],
    ["strict", "patient-derived", tool, "allow"],
    ["strict", "public", destructive, "ask"],
    ["strict", "patient-derived", destructive, "ask"],
    ["strict", "public", playbook, "allow"],
    ["strict", "patient-derived", playbook, "allow"],
    ["strict", null, shell, "deny"],
    ["strict", "simulated", shell, "deny"],
    ["strict", "patient-derived", shell, "deny"],
    // Open: also shell commands, each one asked; destructive Tools still ask (D32).
    ["open", null, tool, "allow"],
    ["open", "public", tool, "allow"],
    ["open", "simulated", destructive, "ask"],
    ["open", "simulated", approval, "ask"],
    ["open", "public", playbook, "allow"],
    ["open", null, shell, "ask"],
    ["open", "public", shell, "ask"],
    ["open", "simulated", shell, "ask"],
    // Open on a patient-derived Dataset is Strict, whatever the session asked for (D30).
    ["open", "patient-derived", tool, "allow"],
    ["open", "patient-derived", destructive, "ask"],
    ["open", "patient-derived", approval, "ask"],
    ["open", "patient-derived", shell, "deny"],
  ];
  test.each(cases)("%s, %s Dataset: %o is %s", (mode, datasetOrigin, action, outcome) => {
    const decision = decide(action, { mode, datasetOrigin });
    expect(decision.outcome).toBe(outcome);
    if (decision.outcome !== "allow") expect(decision.reason).not.toBe("");
  });

  test("a shell command denied on a patient-derived Dataset says it is locked", () => {
    const decision = decide(shell, { mode: "open", datasetOrigin: "patient-derived" });
    expect(decision.outcome === "deny" && decision.reason).toMatch(/patient-derived/);
  });

  test("a shell command denied in Strict mode says it needs Open mode", () => {
    const decision = decide(shell, { mode: "strict", datasetOrigin: "public" });
    expect(decision.outcome === "deny" && decision.reason).toMatch(/Open mode/);
  });
});
