// The fit-model Tool through the Tool runner with real R: Specifications are
// refused before R fits anything, and fits to simulated Datasets recover the
// parameters they were simulated with.
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  tools,
  type FitModelOutput,
  type Project,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";
import { relative } from "./nca-fixtures.ts";
import {
  ONE_COMPARTMENT_INFUSION,
  ORAL,
  simulate,
  TWO_COMPARTMENT_IV,
  type Population,
} from "./fit-model-fixtures.ts";

const cache = await mkdtemp(join(tmpdir(), "pkh-model-cache-"));
let runner: ToolRunner;
beforeAll(() => {
  runner = createRunner({ r: { env: { ...process.env, PKH_MODEL_CACHE: cache } } });
});
afterAll(async () => {
  await runner.close();
});

const ORAL_UNITS = { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" };

/** A new Project holding the file as its Dataset, with the route recorded if given. */
async function importFile(file: string, route?: string): Promise<Project> {
  const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-fit-")));
  const run = await runner.run(project, "import-dataset", {
    file,
    origin: "simulated",
    units: ORAL_UNITS,
    ...(route === undefined ? {} : { route }),
  });
  expect(run.status, run.error?.message).toBe("succeeded");
  return project;
}

const oralProject = async (population: Population = ORAL) =>
  importFile(await simulate(population), "extravascular");

/** A one-compartment oral Model with weight on CL, as the Agent would write it. */
const oralSpec = (changes: Record<string, unknown> = {}) => ({
  format: 1,
  structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
  parameters: { CL: { variability: {} }, VC: { variability: {} }, KA: {} },
  covariates: [{ parameter: "CL", column: "WT", form: "power" }],
  residualError: { type: "proportional" },
  ...changes,
});

async function fit(project: Project, input: object): Promise<RunRecord> {
  return runner.run(project, "fit-model", input);
}

async function fitted(project: Project, input: object) {
  const run = await fit(project, input);
  expect(run.status, run.error?.message).toBe("succeeded");
  return { run, output: run.output as FitModelOutput };
}

function estimate(output: FitModelOutput, name: string): number {
  const found = output.parameters.find((p) => p.name === name)?.estimate;
  if (found === undefined || found === null) throw new Error(`No estimate of ${name}.`);
  return found;
}

describe.runIf(inject("rAvailable"))("refusing a Specification before R fits anything", () => {
  let project: Project;
  beforeAll(async () => {
    project = await oralProject();
  });

  test("with missing or extra parameters, or units of the wrong dimension", async () => {
    await expect(
      fit(project, { model: oralSpec({ parameters: { CL: {}, VC: {} } }) }),
    ).rejects.toThrow(/needs KA/);
    await expect(
      fit(project, {
        model: oralSpec({
          parameters: { CL: { initial: { value: 5, unit: "L" } }, VC: {}, KA: {} },
        }),
      }),
    ).rejects.toThrow(/"L" is a volume unit; expected a flow unit/);
  });

  test("with absorption that contradicts the recorded route, or an unknown covariate", async () => {
    const run = await fit(project, {
      model: oralSpec({
        structure: { compartments: 1, elimination: "linear" },
        parameters: { CL: {}, VC: {} },
        covariates: [{ parameter: "CL", column: "CRCL", form: "linear" }],
      }),
    });
    expect(run.status).toBe("failed");
    expect(run.error?.message).toBe(
      [
        "This Specification cannot be fitted to the Dataset:",
        "- The Dataset's doses are extravascular, so the Model needs absorption: first-order or zero-order.",
        "- CRCL is not a covariate of the Dataset, whose covariates are WT.",
      ].join("\n"),
    );
    expect(run.versions.r).toBeNull();
  });

  test("with a covariate that has no value on some records", async () => {
    const file = await simulate(ORAL);
    const lines = (await readFile(file, "utf8")).split("\n");
    // Subject 1's weight is missing on every record.
    const blanked = lines.map((line) =>
      line.split(",")[0] === "1" ? line.replace(/,[^,]*$/, ",.") : line,
    );
    await writeFile(file, blanked.join("\n"));
    const gaps = await importFile(file, "extravascular");
    const run = await fit(gaps, { model: oralSpec() });
    expect(run.status).toBe("failed");
    expect(run.error?.message).toMatch(/WT has no value for 1 subject with observations/);
  });

  test("of a Dataset with BLQ records, until blq says how to handle them", async () => {
    const blq = await oralProject({ ...ORAL, lloq: 0.5 });
    const run = await fit(blq, { model: oralSpec() });
    expect(run.status).toBe("failed");
    expect(run.error?.message).toMatch(
      /The Dataset has \d+ BLQ records: say how the fit handles them with blq, drop or censored\./,
    );
  });
});

/** A one-compartment IV Model, for infusions. */
const IV_SPEC = {
  format: 1,
  structure: { compartments: 1, elimination: "linear" },
  parameters: { CL: { variability: {} }, VC: { variability: {} } },
  residualError: { type: "proportional" },
};

describe.runIf(inject("rAvailable"))("refusing an infusion fit", () => {
  test("without each infusion's duration, or with it given twice", async () => {
    const withoutDur = await importFile(
      await simulate(ONE_COMPARTMENT_INFUSION, { withoutDur: true }),
      "iv-infusion",
    );
    const none = await fit(withoutDur, { model: IV_SPEC });
    expect(none.error?.message).toMatch(
      /An iv-infusion Dataset without a DUR column needs infusionDuration: each infusion's duration, in h\./,
    );
    const withDur = await importFile(await simulate(ONE_COMPARTMENT_INFUSION), "iv-infusion");
    const twice = await fit(withDur, { model: IV_SPEC, infusionDuration: 2 });
    expect(twice.error?.message).toMatch(
      /The Dataset gives each infusion's duration in DUR: leave infusionDuration out\./,
    );
    const oral = await fit(await oralProject(), { model: oralSpec(), infusionDuration: 2 });
    expect(oral.error?.message).toMatch(
      /infusionDuration applies to an iv-infusion Dataset only\./,
    );
    const bolus = await importFile(await simulate(ONE_COMPARTMENT_INFUSION), "iv-bolus");
    expect((await fit(bolus, { model: IV_SPEC })).error?.message).toMatch(
      /DUR column gives infusion durations, but its doses are recorded as iv-bolus/,
    );
  });
});

// A fit takes seconds alone, but SAEM with a rerun takes over 30 s when CI
// runs other fits (such as the CLI's, and fit-models', which fills every
// core) at the same time on two cores.
describe.runIf(inject("fitAvailable"))("fitting simulated Datasets", { timeout: 180_000 }, () => {
  let oral: Project;
  beforeAll(async () => {
    oral = await oralProject();
  });

  test("recovers a one-compartment oral Model with FOCEi, and records how it started", async () => {
    const { run, output } = await fitted(oral, {
      model: oralSpec({
        parameters: {
          CL: { initial: { value: 80, unit: "mL/min" }, variability: {} },
          VC: { variability: {} },
          KA: {},
        },
      }),
    });
    // 24 subjects with 30% and 20% variability: typical values within 15%.
    expect(relative(estimate(output, "CL"), (5 * 1000) / 60)).toBeLessThan(0.15);
    expect(output.parameters.find((p) => p.name === "CL")?.unit).toBe("mL/min");
    expect(relative(estimate(output, "VC"), 50)).toBeLessThan(0.15);
    expect(relative(estimate(output, "KA"), 1.2)).toBeLessThan(0.15);
    // The weight exponent is less certain: within 3 SE of the simulated 0.75.
    const exponent = output.covariateEffects[0];
    expect(Math.abs((exponent?.estimate ?? 0) - 0.75)).toBeLessThan(3 * (exponent?.se ?? 0));
    expect(output.fittedModel).toMatchObject({
      label: null,
      custom: false,
      basedOn: null,
      estimation: { method: "focei", seed: null },
      blq: null,
      subjects: 24,
      observations: 240,
      estimatedParameters: 7,
    });
    expect(output.initialValues.parameters[0]?.value).toBeCloseTo(4.8, 10);
    const [cl, vc, ka] = output.initialValues.parameters;
    expect(cl).toMatchObject({ name: "CL", unit: "L/h", derivedBy: null });
    expect(vc).toMatchObject({ name: "VC", unit: "L" });
    expect(vc?.derivedBy).toMatch(/lambda-z/);
    expect(ka).toMatchObject({ name: "KA", unit: "1/h" });
    expect(ka?.derivedBy).toMatch(/Tmax/);
    expect(output.convergence.covarianceStep).toBe("succeeded");
    expect(run.versions.r?.packages).toHaveProperty("nlmixr2est");
    expect(run.runFiles).toEqual([
      `runs/${run.id}/model.R`,
      `runs/${run.id}/covariance.csv`,
      `runs/${run.id}/predictions.csv`,
    ]);
    // The Specification as fitted can be fitted again: every initial value is filled in.
    expect(output.specification.parameters.VC?.initial?.unit).toBe("L");
    expect(typeof output.specification.covariates?.[0]?.reference).toBe("number");
    expect(Object.keys(output.individualParameters[0]?.randomEffects ?? {})).toEqual(["CL", "VC"]);
    expect(await oral.readText(`runs/${run.id}/model.R`)).toMatch(/cov1 is the Dataset column WT/);

    // The Agent sees aggregates and per-subject parameters, never a record's value.
    const view = JSON.stringify(tools.get("fit-model")?.agentView(output));
    const predictions = (await oral.readText(`runs/${run.id}/predictions.csv`)).split("\n");
    expect(predictions[0]).toBe('"ID","TIME","DV","PRED","IPRED","CWRES","IWRES"');
    for (const row of predictions.slice(1, 40)) {
      for (const value of row.split(",").slice(2)) {
        if (value !== "" && Number(value) !== 0) expect(view).not.toContain(value);
      }
    }
  });

  test("repeats exactly on a rerun, which compiles nothing", async () => {
    const { run } = await fitted(oral, { model: oralSpec() });
    const compiled = await readdir(cache);
    expect(compiled.length).toBeGreaterThan(0);
    const report = await runner.rerun(oral, run.id);
    expect(report.matches, JSON.stringify(report.differences)).toBe(true);
    expect(await readdir(cache)).toEqual(compiled);
  });

  test("recovers a two-compartment IV Model with FOCEi", async () => {
    const project = await importFile(await simulate(TWO_COMPARTMENT_IV), "iv-bolus");
    const { output } = await fitted(project, {
      model: {
        format: 1,
        structure: { compartments: 2, elimination: "linear" },
        parameters: { CL: { variability: {} }, VC: { variability: {} }, Q: {}, VP: {} },
        residualError: { type: "proportional" },
      },
    });
    for (const [name, value] of [
      ["CL", 4],
      ["VC", 20],
      ["Q", 10],
      ["VP", 40],
    ] as const) {
      expect(relative(estimate(output, name), value), name).toBeLessThan(0.2);
    }
  });

  test("recovers a one-compartment IV infusion Model, with durations from DUR or infusionDuration", async () => {
    const fromDur = await fitted(
      await importFile(await simulate(ONE_COMPARTMENT_INFUSION), "iv-infusion"),
      { model: IV_SPEC },
    );
    expect(relative(estimate(fromDur.output, "CL"), 4), "CL").toBeLessThan(0.15);
    expect(relative(estimate(fromDur.output, "VC"), 30), "VC").toBeLessThan(0.15);
    const given = await fitted(
      await importFile(
        await simulate(ONE_COMPARTMENT_INFUSION, { withoutDur: true }),
        "iv-infusion",
      ),
      { model: IV_SPEC, infusionDuration: 2 },
    );
    expect(given.output.fittedModel.objectiveFunction).toBe(
      fromDur.output.fittedModel.objectiveFunction,
    );
  });

  test("recovers a one-compartment oral Model with seeded SAEM, which repeats exactly", async () => {
    const { run, output } = await fitted(oral, {
      model: oralSpec({ covariates: [] }),
      estimation: "saem",
      seed: 7,
    });
    expect(output.fittedModel.estimation).toEqual({ method: "saem", seed: 7 });
    // Without the weight effect, CL's typical value is that of the median weight.
    expect(relative(estimate(output, "CL"), 5)).toBeLessThan(0.25);
    expect(relative(estimate(output, "VC"), 50)).toBeLessThan(0.2);
    expect(relative(estimate(output, "KA"), 1.2)).toBeLessThan(0.2);
    const report = await runner.rerun(oral, run.id);
    expect(report.matches, JSON.stringify(report.differences)).toBe(true);
  });

  test("drops or censors BLQ records", async () => {
    const project = await oralProject({ ...ORAL, lloq: 0.4 });
    const dropped = await fitted(project, { model: oralSpec(), blq: "drop" });
    expect(dropped.output.fittedModel.blq).toBe("drop");
    expect(dropped.output.counts.dropped).toBeGreaterThan(0);
    const censored = await fitted(project, { model: oralSpec(), blq: "censored" });
    expect(censored.output.counts.censored).toBe(dropped.output.counts.dropped);
    expect(censored.output.fittedModel.observations).toBe(240);
    expect(relative(estimate(censored.output, "CL"), 5)).toBeLessThan(0.2);
    expect(relative(estimate(dropped.output, "CL"), 5)).toBeLessThan(0.3);
  });

  test("can be cancelled, and a failing fit quotes no Dataset value", async () => {
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort();
    }, 1000);
    const cancelled = await runner.run(
      oral,
      "fit-model",
      { model: oralSpec(), estimation: "saem" },
      { signal: controller.signal },
    );
    expect(cancelled.status).toBe("failed");
    expect(cancelled.error?.message).toMatch(/cancel/i);

    // Every observation is BLQ and dropped, so nlmixr2 itself fails; every
    // initial value is given, so nothing is derived from the records first.
    const empty = await oralProject({ ...ORAL, lloq: 1000 });
    const failing = await fit(empty, {
      blq: "drop",
      model: oralSpec({
        parameters: {
          CL: { initial: { value: 5, unit: "L/h" } },
          VC: { initial: { value: 50, unit: "L" } },
          KA: { initial: { value: 1, unit: "1/h" } },
        },
        covariates: [],
        residualError: { type: "proportional", proportional: 0.1 },
      }),
    });
    expect(failing.status).toBe("failed");
    expect(failing.error?.message).toMatch(/nlmixr2 could not fit the Model: /);
    // No number at all, beside the engine's name.
    expect(failing.error?.message.replaceAll("nlmixr2", "")).not.toMatch(/\d/);
  });
});
