// Finding fitted Models in Run records: one per fit-model Run, one per
// succeeded Candidate Model of a fit-models Run, with the Specification as
// fitted and the Run's own files, so that diagnostics, comparison and the
// Model History resolve references the same way.
import { describe, expect, test } from "vitest";
import type { RunRecord } from "../../project/index.ts";
import {
  failedCandidatesIn,
  findFittedModel,
  fittedModelsIn,
  parseModelReference,
  type FittedModel,
  type ModelSpecification,
} from "../index.ts";

const SPEC: ModelSpecification = {
  format: 1,
  structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
  parameters: { CL: { variability: { cv: 30 } }, VC: {}, KA: {} },
  residualError: { type: "proportional" },
};

const FITTED: FittedModel = {
  label: null,
  description: "One-compartment Model.",
  custom: false,
  basedOn: null,
  datasetFingerprint: "sha256:abc",
  estimation: { method: "focei", seed: null },
  blq: null,
  objectiveFunction: 100,
  aic: 110,
  bic: 120,
  estimatedParameters: 5,
  subjects: 12,
  observations: 132,
};

function record(id: string, fields: Partial<RunRecord>): RunRecord {
  return {
    id,
    tool: { name: "fit-model", version: "0.1.0" },
    status: "succeeded",
    summary: "",
    startedAt: "",
    finishedAt: "",
    input: {},
    versions: { pkh: "0", r: null },
    datasetFingerprint: "sha256:abc",
    files: [],
    script: null,
    runFiles: [],
    ...fields,
  };
}

const UNITS = { time: "h", concentration: "mg/L", amount: "mg" };

const single = record("0003", {
  output: { fittedModel: FITTED, specification: SPEC, units: UNITS, parameters: [] },
  runFiles: ["runs/0003/model.R", "runs/0003/covariance.csv", "runs/0003/predictions.csv"],
});

const candidates = record("0004", {
  tool: { name: "fit-models", version: "0.1.0" },
  output: {
    candidates: [
      { name: "one-cmt", status: "succeeded", fittedModel: FITTED, specification: SPEC },
      { name: "two-cmt", status: "failed", error: "The fit did not converge." },
      {
        name: "custom",
        status: "succeeded",
        fittedModel: { ...FITTED, custom: true, basedOn: "0004/one-cmt" },
        specification: null,
      },
    ],
    comparison: [],
  },
  runFiles: [
    "runs/0004/one-cmt/model.R",
    "runs/0004/one-cmt/predictions.csv",
    "runs/0004/custom/model.R",
    "runs/0004/custom/predictions.csv",
  ],
});

describe("the fitted Models in a Run", () => {
  test("a fit is one Model, with its Specification, its own files and its units", () => {
    expect(fittedModelsIn(single)).toEqual([
      {
        reference: { run: "0003", candidate: null },
        fittedModel: FITTED,
        specification: SPEC,
        files: {
          model: "runs/0003/model.R",
          predictions: "runs/0003/predictions.csv",
          covariance: "runs/0003/covariance.csv",
        },
        units: UNITS,
      },
    ]);
    expect(fittedModelsIn(candidates)[0]?.units).toBeNull();
  });

  test("each succeeded Candidate Model is one, with the files in its folder", () => {
    const models = fittedModelsIn(candidates);
    expect(models.map((m) => m.reference.candidate)).toEqual(["one-cmt", "custom"]);
    expect(models[0]?.files).toEqual({
      model: "runs/0004/one-cmt/model.R",
      predictions: "runs/0004/one-cmt/predictions.csv",
      covariance: null,
    });
    // A Custom Model has no Specification.
    expect(models[1]?.specification).toBeNull();
    expect(failedCandidatesIn(candidates)).toEqual([
      {
        reference: { run: "0004", candidate: "two-cmt" },
        error: "The fit did not converge.",
        basedOn: null,
      },
    ]);
  });

  test("a fit-custom-model Run is one Model, marked custom with its text and no Specification", () => {
    const code = "function() { ini({ tcl <- 1 }); model({ cp <- tcl; cp ~ add(tcl) }) }";
    const custom = record("0006", {
      tool: { name: "fit-custom-model", version: "0.1.0" },
      output: { fittedModel: { ...FITTED, custom: true, code }, parameters: [] },
      runFiles: ["runs/0006/model.R", "runs/0006/predictions.csv"],
    });
    const [model] = fittedModelsIn(custom);
    expect(model?.fittedModel).toMatchObject({ custom: true, code });
    expect(model?.specification).toBeNull();
    expect(model?.files.model).toBe("runs/0006/model.R");
  });

  test("Runs that fitted nothing, or failed, hold none", () => {
    expect(
      fittedModelsIn(record("0001", { tool: { name: "nca", version: "1" }, output: {} })),
    ).toEqual([]);
    expect(fittedModelsIn(record("0005", { status: "failed", output: undefined }))).toEqual([]);
  });
});

describe("finding a referenced Model", () => {
  test("finds a fit by its Run and a candidate by its name", () => {
    expect(findFittedModel(single, parseModelReference("0003")).files.model).toBe(
      "runs/0003/model.R",
    );
    expect(findFittedModel(candidates, parseModelReference("0004/one-cmt")).specification).toEqual(
      SPEC,
    );
  });

  test("says why a reference names no fitted Model", () => {
    const find = (run: RunRecord, text: string) => () =>
      findFittedModel(run, parseModelReference(text));
    expect(find(candidates, "0004")).toThrow(
      /Run 0004 fitted Candidate Models: name one, such as 0004\/one-cmt/,
    );
    expect(find(candidates, "0004/two-cmt")).toThrow(
      /Candidate Model 0004\/two-cmt failed: The fit did not converge\./,
    );
    expect(find(candidates, "0004/three-cmt")).toThrow(
      /Run 0004 has no Candidate Model three-cmt: its candidates are one-cmt, two-cmt and custom\./,
    );
    expect(find(single, "0003/one-cmt")).toThrow(
      /Run 0003 fitted one Model, not Candidate Models: refer to it as 0003\./,
    );
    expect(
      find(record("0001", { tool: { name: "nca", version: "1" }, output: {} }), "0001"),
    ).toThrow(/Run 0001 \(nca\) did not fit a Model\./);
    expect(find(record("0006", { status: "failed", error: { message: "x" } }), "0006")).toThrow(
      /Run 0006 failed, so it holds no fitted Model\./,
    );
    expect(() => findFittedModel(single, { run: "0004", candidate: null })).toThrow(
      /is Run 0003, not 0004/,
    );
  });
});

describe("a Candidate Model derived from another of the same Run", () => {
  // A covariate search names Models of its own Run by name alone, since its
  // Run's id is not known while it runs.
  const search = record("0007", {
    tool: { name: "covariate-search", version: "0.1.0" },
    input: { basedOn: "0003" },
    output: {
      candidates: [
        {
          name: "f1-cl-wt",
          status: "succeeded",
          fittedModel: { ...FITTED, basedOn: "0003" },
          specification: SPEC,
        },
        {
          name: "f2-vc-age",
          status: "succeeded",
          fittedModel: { ...FITTED, basedOn: "f1-cl-wt" },
          specification: SPEC,
        },
        { name: "f2-ka-sex", status: "failed", error: "No.", basedOn: "f1-cl-wt" },
      ],
    },
  });

  test("is read with the full reference, whoever reads it", () => {
    expect(fittedModelsIn(search).map((m) => m.fittedModel.basedOn)).toEqual([
      "0003",
      "0007/f1-cl-wt",
    ]);
    expect(findFittedModel(search, parseModelReference("0007/f2-vc-age")).fittedModel.basedOn).toBe(
      "0007/f1-cl-wt",
    );
  });

  test("a failed Candidate Model may name the Model it was derived from, read the same way", () => {
    expect(failedCandidatesIn(search)).toEqual([
      {
        reference: { run: "0007", candidate: "f2-ka-sex" },
        error: "No.",
        basedOn: "0007/f1-cl-wt",
      },
    ]);
    expect(failedCandidatesIn(candidates)[0]?.basedOn).toBeNull();
  });
});
