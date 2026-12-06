// compare-models and select-model (D14, D32) through the Tool runner, on
// fitted Models recorded as Runs: the comparison's values and likelihood-ratio
// test from R, its refusals, and selections that roll the Model History back
// without deleting anything.
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createRunner,
  initProject,
  readModelHistory,
  type FittedModel,
  type Project,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, test } from "vitest";

let runner: ToolRunner;
beforeAll(() => {
  runner = createRunner();
});
afterAll(async () => {
  await runner.close();
});

const BASE = {
  format: 1,
  structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
  parameters: {
    CL: { initial: { value: 5, unit: "L/h" }, variability: { cv: 30 } },
    VC: { initial: { value: 50, unit: "L" }, variability: { cv: 30 } },
    KA: { initial: { value: 1, unit: "1/h" } },
  },
  residualError: { type: "proportional", proportional: 0.1 },
};
const WT_ON_CL = { parameter: "CL", column: "WT", form: "power", reference: 70, initial: 0.75 };
const SEX_ON_VC = { parameter: "VC", column: "SEX", form: "categorical", reference: 0, initial: 0 };

function fitted(overrides: Partial<FittedModel>): FittedModel {
  return {
    label: null,
    description: "One-compartment Model with first-order absorption and linear elimination.",
    custom: false,
    basedOn: null,
    datasetFingerprint: "sha256:data",
    estimation: { method: "focei", seed: null },
    blq: null,
    objectiveFunction: 110,
    aic: 122,
    bic: 140,
    estimatedParameters: 6,
    subjects: 20,
    observations: 200,
    ...overrides,
  };
}

/** Record a fit-model Run with a fitted Model summary, as fit-model would. */
async function recordFit(
  project: Project,
  specification: object,
  summary: Partial<FittedModel>,
): Promise<string> {
  const record = await project.recordRun(
    {
      tool: { name: "fit-model", version: "0.1.0" },
      status: "succeeded",
      summary: "FOCEi fit",
      startedAt: "2026-12-06T00:00:00Z",
      finishedAt: "2026-12-06T00:00:10Z",
      input: { model: specification, ...(summary.basedOn ? { basedOn: summary.basedOn } : {}) },
      output: { fittedModel: fitted(summary), specification },
      versions: { pkh: "0.0.0-test", r: null },
      datasetFingerprint: summary.datasetFingerprint ?? "sha256:data",
    },
    [],
  );
  return record.id;
}

async function succeeded(run: Promise<RunRecord>): Promise<RunRecord> {
  const record = await run;
  expect(record.status, record.error?.message).toBe("succeeded");
  return record;
}

async function failure(run: Promise<RunRecord>): Promise<string> {
  const record = await run;
  expect(record.status).toBe("failed");
  return record.error?.message ?? "";
}

let project: Project;
beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-models-")));
});

describe.runIf(inject("rAvailable"))("compare-models", () => {
  test("a Model plus one covariate effect: nested with one degree of freedom, p from R's chi-squared test", async () => {
    const base = await recordFit(project, BASE, {});
    const withWt = await recordFit(
      project,
      { ...BASE, covariates: [WT_ON_CL] },
      { basedOn: base, objectiveFunction: 100, aic: 114, bic: 133, estimatedParameters: 7 },
    );

    const run = await succeeded(
      runner.run(project, "compare-models", { first: base, second: withWt }),
    );

    expect(run.output).toMatchObject({
      first: { reference: base, objectiveFunction: 110 },
      second: { reference: withWt, objectiveFunction: 100 },
      change: { objectiveFunction: -10, aic: -8, bic: -7, estimatedParameters: 1 },
      nesting: {
        reduced: base,
        full: withWt,
        addedEffects: [{ parameter: "CL", column: "WT", form: "power" }],
        degreesOfFreedom: 1,
        likelihoodRatio: { statistic: 10, degreesOfFreedom: 1 },
      },
    });
    // R: pchisq(10, 1, lower.tail = FALSE)
    const pValue = (run.output as { nesting: { likelihoodRatio: { pValue: number } } }).nesting
      .likelihoodRatio.pValue;
    expect(pValue).toBeCloseTo(0.0015654022580025519, 15);
    expect(run.summary).toBe(
      `Model ${withWt} against ${base}: OFV change -10.00 (1 df, p = 0.0016)`,
    );
  });

  test("a categorical effect: as many degrees of freedom as estimated parameters it adds, in either order", async () => {
    const base = await recordFit(project, BASE, {});
    const withSex = await recordFit(
      project,
      { ...BASE, covariates: [SEX_ON_VC] },
      { objectiveFunction: 103.5, estimatedParameters: 8 },
    );

    const run = await succeeded(
      runner.run(project, "compare-models", { first: withSex, second: base }),
    );

    expect(run.output).toMatchObject({
      change: { objectiveFunction: 6.5, estimatedParameters: -2 },
      nesting: { reduced: base, full: withSex, degreesOfFreedom: 2 },
    });
    // R: pchisq(6.5, 2, lower.tail = FALSE)
    expect(
      (run.output as { nesting: { likelihoodRatio: { pValue: number } } }).nesting.likelihoodRatio
        .pValue,
    ).toBeCloseTo(0.038774207831722009, 15);
  });

  test("Models that are not nested by covariate effects get no p-value", async () => {
    const base = await recordFit(project, BASE, {});
    const combined = await recordFit(
      project,
      { ...BASE, residualError: { type: "combined" } },
      { objectiveFunction: 104, estimatedParameters: 7 },
    );

    const run = await succeeded(
      runner.run(project, "compare-models", { first: base, second: combined }),
    );

    expect(run.output).toMatchObject({ change: { objectiveFunction: -6 }, nesting: null });
    expect(run.summary).toMatch(/not known to be nested/);
  });
});

// Refused before R is called, so these run without it.
describe("compare-models refusals", () => {
  test("refuses Models fitted to different Datasets, methods or BLQ handling", async () => {
    const base = await recordFit(project, BASE, { blq: "drop" });
    const other = await recordFit(project, BASE, {
      datasetFingerprint: "sha256:reimported",
      estimation: { method: "saem", seed: 1 },
      blq: "censored",
    });

    const message = await failure(
      runner.run(project, "compare-models", { first: base, second: other }),
    );

    expect(message).toMatch(/cannot be compared/);
    expect(message).toMatch(/different Datasets/);
    expect(message).toMatch(/different methods \(FOCEi and SAEM\)/);
    expect(message).toMatch(/BLQ records differently \(drop and censored\)/);
  });

  test("refuses a Run that fitted no Model, and the same Model twice", async () => {
    const base = await recordFit(project, BASE, {});
    expect(
      await failure(runner.run(project, "compare-models", { first: base, second: "0042" })),
    ).toMatch(/There is no Run 0042/);
    expect(
      await failure(runner.run(project, "compare-models", { first: base, second: base })),
    ).toMatch(/two different Models/);
  });
});

describe("select-model", () => {
  test("makes a Model current with its reason, and rolls back to an earlier one without deleting anything", async () => {
    const base = await recordFit(project, BASE, { label: "base" });
    const withWt = await recordFit(
      project,
      { ...BASE, covariates: [WT_ON_CL] },
      { basedOn: base, label: "WT on CL" },
    );
    expect((await readModelHistory(project)).current).toBeNull();

    const first = await succeeded(
      runner.run(project, "select-model", { model: withWt, reason: "Lowest OFV." }),
    );
    expect(first.output).toMatchObject({ model: withWt, previous: null, reason: "Lowest OFV." });
    expect(first.files).toEqual(["models/current.json"]);
    expect(JSON.parse(await readFile(join(project.root, "models/current.json"), "utf8"))).toEqual({
      format: 1,
      model: withWt,
      previous: null,
      reason: "Lowest OFV.",
      label: "WT on CL",
    });

    const back = await succeeded(
      runner.run(project, "select-model", { model: base, reason: "WT effect not plausible." }),
    );
    expect(back.output).toMatchObject({ model: base, previous: withWt });
    expect(back.summary).toBe(`Model ${base} is the Current Model, replacing ${withWt}`);

    const history = await readModelHistory(project);
    expect(history.current).toMatchObject({ model: base, run: back.id });
    expect(history.models.map((node) => node.reference)).toEqual([base, withWt]);
    expect((await project.listRuns()).map((run) => run.id)).toEqual([
      base,
      withWt,
      first.id,
      back.id,
    ]);
  });

  test("records a new reason for the Current Model", async () => {
    const base = await recordFit(project, BASE, {});
    await succeeded(runner.run(project, "select-model", { model: base, reason: "Only one." }));
    const again = await succeeded(
      runner.run(project, "select-model", { model: base, reason: "Diagnostics checked." }),
    );
    expect(again.output).toMatchObject({ model: base, previous: base });
    expect(again.summary).toBe(`Model ${base} stays the Current Model, for a new reason`);
    expect((await readModelHistory(project)).current?.reason).toBe("Diagnostics checked.");
  });

  test("refuses what is not a fitted Model and a choice without a reason", async () => {
    const base = await recordFit(project, BASE, {});
    await succeeded(runner.run(project, "select-model", { model: base, reason: "Only one." }));
    const failed = await project.recordRun(
      {
        tool: { name: "fit-model", version: "0.1.0" },
        status: "failed",
        summary: "fit-model failed",
        startedAt: "2026-12-06T00:00:00Z",
        finishedAt: "2026-12-06T00:00:10Z",
        input: { model: BASE },
        error: { message: "The fit did not converge." },
        versions: { pkh: "0.0.0-test", r: null },
        datasetFingerprint: null,
      },
      [],
    );

    expect(
      await failure(runner.run(project, "select-model", { model: failed.id, reason: "x" })),
    ).toMatch(/failed, so it holds no fitted Model/);
    await expect(runner.run(project, "select-model", { model: base, reason: " " })).rejects.toThrow(
      /Say why this Model is chosen/,
    );
  });
});
