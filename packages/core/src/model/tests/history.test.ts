// The Model History (D14): the tree of fitted Models built from Run records,
// with failed fits, Candidate Models and the Current Model chosen by selections.
import { describe, expect, test } from "vitest";
import type { RunRecord } from "../../project/index.ts";
import { buildModelHistory, type FittedModel, type ModelHistoryNode } from "../index.ts";

const TOOLS = {
  fittingTools: ["fit-model", "fit-models"],
  selectionTool: "select-model",
  diagnosisTool: "diagnose-model",
};

function summary(overrides: Partial<FittedModel> = {}): FittedModel {
  return {
    label: null,
    description: "One-compartment Model.",
    custom: false,
    basedOn: null,
    datasetFingerprint: "sha256:data",
    estimation: { method: "focei", seed: null },
    blq: null,
    objectiveFunction: 100,
    aic: 110,
    bic: 120,
    estimatedParameters: 5,
    subjects: 12,
    observations: 120,
    ...overrides,
  };
}

function record(id: string, tool: string, fields: Partial<RunRecord>): RunRecord {
  return {
    id,
    tool: { name: tool, version: "0.1.0" },
    status: "succeeded",
    summary: `${tool} Run`,
    startedAt: "2026-12-06T00:00:00Z",
    finishedAt: "2026-12-06T00:00:01Z",
    input: {},
    versions: { pkh: "0.0.0", r: null },
    datasetFingerprint: "sha256:data",
    files: [],
    script: null,
    runFiles: [],
    ...fields,
  };
}

const fit = (id: string, basedOn: string | null, label: string) =>
  record(id, "fit-model", {
    input: basedOn === null ? {} : { basedOn },
    output: { fittedModel: summary({ basedOn, label }) },
    runFiles: [`runs/${id}/model.R`, `runs/${id}/predictions.csv`],
  });

const failedFit = (id: string, basedOn: string | null) =>
  record(id, "fit-model", {
    status: "failed",
    input: basedOn === null ? {} : { basedOn },
    error: { message: "The fit did not converge." },
  });

const select = (id: string, model: string, reason: string) =>
  record(id, "select-model", {
    input: { model, reason },
    output: { model, previous: null, reason },
  });

/** A tree as nested [reference, children] pairs, for readable expectations. */
function shape(nodes: readonly ModelHistoryNode[]): unknown[] {
  return nodes.map((node) =>
    node.children.length === 0 ? node.reference : [node.reference, shape(node.children)],
  );
}

describe("the Model History", () => {
  const runs = [
    record("0001", "import-dataset", { output: { rows: 10 } }),
    fit("0002", null, "one compartment"),
    record("0003", "nca", { output: { subjects: [] } }),
    fit("0004", "0002", "two compartments"),
    failedFit("0005", "0002"),
    fit("0006", "0004", "two compartments, WT on CL"),
    record("0007", "fit-models", {
      input: { basedOn: "0002" },
      output: {
        candidates: [
          { name: "lag", status: "succeeded", fittedModel: summary({ basedOn: "0002" }) },
          { name: "mm", status: "failed", error: "The model would not compile." },
        ],
      },
    }),
    fit("0008", "0004", "two compartments, proportional error"),
    select("0009", "0006", "Lowest OFV with good diagnostics."),
    select("0010", "0004", "Back to the base Model."),
  ];
  const history = buildModelHistory(runs, TOOLS);

  test("is the tree the basedOn links make, with branches, failed fits and Candidate Models", () => {
    expect(shape(history.roots)).toEqual([
      ["0002", [["0004", ["0006", "0008"]], "0005", "0007/lag", "0007/mm"]],
    ]);
  });

  test("lists every Model and failed fit oldest first, and only those", () => {
    expect(history.models.map((node) => [node.reference, node.status])).toEqual([
      ["0002", "fitted"],
      ["0004", "fitted"],
      ["0005", "failed"],
      ["0006", "fitted"],
      ["0007/lag", "fitted"],
      ["0007/mm", "failed"],
      ["0008", "fitted"],
    ]);
    expect(history.models.find((node) => node.reference === "0005")).toMatchObject({
      fittedModel: null,
      error: "The fit did not converge.",
      basedOn: "0002",
    });
    expect(history.models.find((node) => node.reference === "0007/mm")?.error).toBe(
      "The model would not compile.",
    );
  });

  test("makes the latest selection the Current Model, keeping every earlier one", () => {
    expect(history.current).toEqual({
      run: "0010",
      model: "0004",
      reason: "Back to the base Model.",
    });
    expect(history.selections.map((selection) => selection.model)).toEqual(["0006", "0004"]);
  });

  test("has no Current Model before any selection", () => {
    expect(buildModelHistory(runs.slice(0, 8), TOOLS).current).toBeNull();
  });

  test("ignores failed selections", () => {
    const failed = record("0011", "select-model", {
      status: "failed",
      input: { model: "0008", reason: "x" },
      error: { message: "No." },
    });
    expect(buildModelHistory([...runs, failed], TOOLS).current?.model).toBe("0004");
  });

  test("shows a Model derived from something that is not a fitted Model as a root, saying so", () => {
    const orphans = buildModelHistory(
      [
        fit("0001", null, "a"),
        failedFit("0002", null),
        fit("0003", "0002", "b"),
        fit("0004", "0099", "c"),
      ],
      TOOLS,
    );
    expect(shape(orphans.roots)).toEqual(["0001", "0002", "0003", "0004"]);
    expect(orphans.roots.map((node) => node.unknownBasis)).toEqual([false, false, true, true]);
  });

  test("lists the tree depth first, each node under the one it was derived from", () => {
    expect(history.lines.map(({ node, depth, parent }) => [node.reference, depth, parent])).toEqual(
      [
        ["0002", 0, null],
        ["0004", 1, "0002"],
        ["0006", 2, "0004"],
        ["0008", 2, "0004"],
        ["0005", 1, "0002"],
        ["0007/lag", 1, "0002"],
        ["0007/mm", 1, "0002"],
      ],
    );
  });

  test("names each Model's latest succeeded diagnosis", () => {
    const diagnose = (id: string, model: string, failed = false) =>
      record(id, "diagnose-model", {
        input: { model },
        ...(failed ? { status: "failed" as const, error: { message: "x" } } : { output: {} }),
      });
    const diagnosed = buildModelHistory(
      [...runs, diagnose("0011", "0004"), diagnose("0012", "0004"), diagnose("0013", "0004", true)],
      TOOLS,
    );
    const latest = (reference: string) =>
      diagnosed.models.find((node) => node.reference === reference)?.latestDiagnosis;
    expect(latest("0004")).toBe("0012");
    expect(latest("0002")).toBeNull();
  });

  test("an empty Project has an empty history", () => {
    expect(buildModelHistory([], TOOLS)).toMatchObject({ roots: [], models: [], current: null });
  });
});

describe("a covariate search in the Model History", () => {
  test("each step's Models sit under the Model the step started from, failed fits included", () => {
    const search = record("0003", "covariate-search", {
      input: { basedOn: "0002" },
      output: {
        candidates: [
          { name: "f1-cl-wt", status: "succeeded", fittedModel: summary({ basedOn: "0002" }) },
          { name: "f1-vc-age", status: "succeeded", fittedModel: summary({ basedOn: "0002" }) },
          { name: "f2-vc-age", status: "succeeded", fittedModel: summary({ basedOn: "f1-cl-wt" }) },
          { name: "b1-cl-wt", status: "failed", error: "No.", basedOn: "f2-vc-age" },
        ],
      },
    });
    const history = buildModelHistory([fit("0002", null, "base"), search], {
      ...TOOLS,
      fittingTools: [...TOOLS.fittingTools, "covariate-search"],
    });
    expect(shape(history.roots)).toEqual([
      ["0002", [["0003/f1-cl-wt", [["0003/f2-vc-age", ["0003/b1-cl-wt"]]]], "0003/f1-vc-age"]],
    ]);
  });
});
