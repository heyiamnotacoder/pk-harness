// The covariate-search Tool (M6-1, D41) through the Tool runner with real R:
// stepwise covariate modelling on a simulated Dataset where weight changes
// CL, age changes V and sex changes nothing. Forward inclusion adds the real
// effects and rejects the other, backward elimination keeps or removes them
// by its level, Models fitted earlier are reused, and every Model is in the
// Model History under the Model its step started from.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  readModelHistory,
  tools,
  type CovariateSearchOutput,
  type FitModelOutput,
  type Project,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";
import {
  ONE_COMPARTMENT_INFUSION,
  ORAL_COVARIATES,
  ORAL_WEAK_SEX,
  simulate,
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

const BASE_SPEC = {
  format: 1,
  label: "base",
  structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
  parameters: { CL: { variability: {} }, VC: { variability: {} }, KA: {} },
  residualError: { type: "proportional" },
};

const WT_ON_CL = { parameter: "CL", column: "WT", form: "power", reason: "Allometry." };
const AGE_ON_VC = { parameter: "VC", column: "AGE", form: "linear" };
const SEX_ON_CL = { parameter: "CL", column: "SEX", form: "categorical", reference: 0 };
/** No subject has the reference category 1 of WT, which only R finds out: this fit fails. */
const FAILING = { parameter: "VC", column: "WT", form: "categorical", reference: 1 };

async function projectWithBase(
  population: Population = ORAL_COVARIATES,
): Promise<{ project: Project; base: string }> {
  const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-covariates-")));
  const imported = await runner.run(project, "import-dataset", {
    file: await simulate(population),
    origin: "simulated",
    units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg", AGE: "year", SEX: "1" },
    route: "extravascular",
  });
  expect(imported.status, imported.error?.message).toBe("succeeded");
  const base = await runner.run(project, "fit-model", { model: BASE_SPEC });
  expect(base.status, base.error?.message).toBe("succeeded");
  return { project, base: base.id };
}

function outputOf(run: RunRecord): CovariateSearchOutput {
  expect(run.status, run.error?.message).toBe("succeeded");
  return run.output as CovariateSearchOutput;
}

/** Each step as [direction, chosen effect's name or null, result]. */
const path = (output: CovariateSearchOutput) =>
  output.steps.map((step) => [
    step.direction,
    step.chosen === null ? null : step.tests.find((t) => t.effect === step.chosen)?.name,
    step.result,
  ]);

const SEARCH_TIMEOUT_MS = 600_000;

describe.runIf(inject("fitAvailable"))("covariate-search", { timeout: SEARCH_TIMEOUT_MS }, () => {
  let project: Project;
  let base: string;
  beforeAll(async () => {
    ({ project, base } = await projectWithBase());
  }, SEARCH_TIMEOUT_MS);

  test("adds the real effects, rejects the other, keeps them in backward elimination, and records every Model", async () => {
    const run = await runner.run(project, "covariate-search", {
      basedOn: base,
      effects: [WT_ON_CL, AGE_ON_VC, SEX_ON_CL, FAILING],
    });
    const output = outputOf(run);
    expect(path(output)).toEqual([
      ["forward", "CL~WT", "f1-cl-wt"],
      ["forward", "VC~AGE", "f2-vc-age"],
      ["forward", null, "f2-vc-age"],
      ["backward", null, "f2-vc-age"],
    ]);
    expect(output.selected).toBe("f2-vc-age");
    expect(output.selectedEffects).toEqual([
      { parameter: "CL", column: "WT", form: "power" },
      { parameter: "VC", column: "AGE", form: "linear" },
    ]);
    expect(output.effects[0]?.reason).toBe("Allometry.");

    // Each test is the likelihood-ratio test R computed against the step's
    // starting Model, with one degree of freedom for each effect here (a
    // categorical one has one per category besides the reference).
    const [first, , third, backward] = output.steps;
    const test = (step: typeof first, name: string) => step?.tests.find((t) => t.name === name);
    expect(test(first, "CL~WT")?.likelihoodRatio).toMatchObject({ degreesOfFreedom: 1 });
    expect(test(first, "CL~SEX")?.likelihoodRatio).toMatchObject({ degreesOfFreedom: 1 });
    expect(test(first, "CL~WT")?.likelihoodRatio?.pValue).toBeLessThan(0.05);
    expect(test(third, "CL~SEX")?.likelihoodRatio?.pValue).toBeGreaterThanOrEqual(0.05);
    // A Model that fails to fit is reported in each step and never chosen.
    expect(test(first, "VC~WT")).toMatchObject({ likelihoodRatio: null, model: "f1-vc-wt" });
    expect(test(first, "VC~WT")?.error).toEqual(expect.any(String));
    // Each one-effect Model was fitted in the first step, so backward
    // elimination reuses them.
    expect(backward?.tests.map((t) => [t.name, t.model, t.reused])).toEqual([
      ["CL~WT", "f1-vc-age", true],
      ["VC~AGE", "f1-cl-wt", true],
    ]);
    for (const t of backward?.tests ?? []) expect(t.likelihoodRatio?.pValue).toBeLessThan(0.01);

    expect(output.candidates.map((c) => [c.name, c.status])).toEqual([
      ["f1-cl-wt", "succeeded"],
      ["f1-vc-age", "succeeded"],
      ["f1-cl-sex", "succeeded"],
      ["f1-vc-wt", "failed"],
      ["f2-vc-age", "succeeded"],
      ["f2-cl-sex", "succeeded"],
      ["f2-vc-wt", "failed"],
      ["f3-cl-sex", "succeeded"],
      ["f3-vc-wt", "failed"],
    ]);
    expect(run.runFiles).toContain(`runs/${run.id}/f2-vc-age/model.R`);
    // Each Model starts where the Model its step started from ended, and the
    // effect it adds where it starts on its own (#90).
    const succeeded = (name: string) => {
      const c = output.candidates.find((x) => x.name === name);
      if (c?.status !== "succeeded") throw new Error(`${name} did not fit.`);
      return c;
    };
    // The first step starts from the base Model's own fit.
    const baseFit = (await project.readRun(base)).output as FitModelOutput;
    expect(succeeded("f1-cl-wt").specification.parameters.CL?.initial?.value).toBe(
      baseFit.parameters.find((p) => p.name === "CL")?.estimate,
    );
    const [f1, f2] = [succeeded("f1-cl-wt"), succeeded("f2-vc-age")];
    const estimate = (name: string) => f1.parameters.find((p) => p.name === name)?.estimate;
    expect(f2.specification.parameters.CL?.initial?.value).toBe(estimate("CL"));
    expect(f2.specification.parameters.KA?.initial?.value).toBe(estimate("KA"));
    expect(f2.specification.residualError.proportional).toBe(
      f1.residualError.proportional?.estimate,
    );
    expect(f2.specification.covariates?.map((c) => [c.column, c.initial])).toEqual([
      ["WT", f1.covariateEffects[0]?.estimate],
      ["AGE", succeeded("f1-vc-age").specification.covariates?.[0]?.initial],
    ]);
    // Fitted as the base Model was.
    const fitted = output.candidates.find((c) => c.name === "f2-vc-age");
    expect(fitted?.status === "succeeded" && fitted.fittedModel.estimation).toEqual({
      method: "focei",
      seed: null,
    });

    // Every Model is in the Model History under the Model its step started
    // from, failed fits included.
    const history = await readModelHistory(project);
    const parent = (reference: string) =>
      history.lines.find((line) => line.node.reference === reference)?.parent;
    const at = (name: string) => `${run.id}/${name}`;
    expect(parent(at("f1-cl-wt"))).toBe(base);
    expect(parent(at("f1-vc-wt"))).toBe(base);
    expect(parent(at("f2-vc-age"))).toBe(at("f1-cl-wt"));
    expect(parent(at("f2-vc-wt"))).toBe(at("f1-cl-wt"));
    expect(parent(at("f3-cl-sex"))).toBe(at("f2-vc-age"));
    // The search does not choose the Current Model.
    expect(history.current).toBeNull();

    // compare-models reads a search's Models like any others, and its test
    // agrees with the step's.
    const compared = await runner.run(project, "compare-models", {
      first: at("f1-cl-wt"),
      second: at("f2-vc-age"),
    });
    expect(compared.status, compared.error?.message).toBe("succeeded");
    const lr = (compared.output as { nesting: { likelihoodRatio: { pValue: number } } }).nesting
      .likelihoodRatio;
    expect(lr.pValue).toBe(test(output.steps[1], "VC~AGE")?.likelihoodRatio?.pValue);
  });

  test("removes effects at a stricter backward level, fitting or reusing the Models without them, and reruns exactly", async () => {
    // SEX has a small effect here, which a loose forward level includes; at
    // 1e-4 backward elimination removes SEX (from a new fit's comparison) and
    // then AGE, keeping WT. (A SEX without effect would be included only when
    // FOCEi happens to end its fit below its parent's OFV: issue #90.)
    const { project, base } = await projectWithBase(ORAL_WEAK_SEX);
    const run = await runner.run(project, "covariate-search", {
      basedOn: base,
      effects: [WT_ON_CL, AGE_ON_VC, SEX_ON_CL],
      forward: 0.9,
      backward: 1e-4,
    });
    const output = outputOf(run);
    expect(path(output)).toEqual([
      ["forward", "CL~WT", "f1-cl-wt"],
      ["forward", "VC~AGE", "f2-vc-age"],
      ["forward", "CL~SEX", "f3-cl-sex"],
      ["backward", "CL~SEX", "f2-vc-age"],
      ["backward", "VC~AGE", "f1-cl-wt"],
      ["backward", null, "f1-cl-wt"],
    ]);
    const [firstRemoval] = output.steps.filter((s) => s.direction === "backward");
    expect(firstRemoval?.tests.map((t) => [t.name, t.model, t.reused])).toEqual([
      ["CL~WT", "b1-cl-wt", false],
      ["VC~AGE", "f2-cl-sex", true],
      ["CL~SEX", "f2-vc-age", true],
    ]);
    // A Model backward elimination fits starts from the Model its step started from.
    const fitted = (name: string) => {
      const c = output.candidates.find((x) => x.name === name);
      if (c?.status !== "succeeded") throw new Error(`${name} did not fit.`);
      return c;
    };
    expect(fitted("b1-cl-wt").specification.parameters.VC?.initial?.value).toBe(
      fitted("f3-cl-sex").parameters.find((p) => p.name === "VC")?.estimate,
    );
    expect(output.selected).toBe("f1-cl-wt");
    const history = await readModelHistory(project);
    expect(history.lines.find((l) => l.node.reference === `${run.id}/b1-cl-wt`)?.parent).toBe(
      `${run.id}/f3-cl-sex`,
    );

    const rerun = await runner.rerun(project, run.id);
    expect(rerun.matches, JSON.stringify(rerun.differences)).toBe(true);
  });

  test("previews the base Model, the effects with their reasons and the most fits, or what stops the search", async () => {
    const effects = [WT_ON_CL, AGE_ON_VC, SEX_ON_CL, FAILING];
    expect(await runner.preview(project, "covariate-search", { basedOn: base, effects })).toEqual({
      basedOn: base,
      base: {
        label: "base",
        estimation: "focei",
        objectiveFunction: expect.any(Number) as unknown,
        covariates: [],
      },
      effects,
      forward: 0.05,
      backward: 0.01,
      timeLimitMinutes: 240,
      // Every set of 4 effects: the bound is exact up to 4.
      maximumFits: 15,
      blockers: [],
    });

    const blockers = async (effect: Record<string, unknown>) => {
      const blocked = await runner.preview(project, "covariate-search", {
        basedOn: base,
        effects: [WT_ON_CL, effect],
      });
      return tools.get("covariate-search")?.previewBlockers(blocked).join(" ");
    };
    expect(await blockers({ ...AGE_ON_VC, column: "HEIGHT" })).toMatch(/HEIGHT/);
    expect(await blockers({ ...AGE_ON_VC, parameter: "Q" })).toMatch(
      /effects\.1.*Q is not a parameter/,
    );
    // A base Model that cannot be read has no preview.
    await expect(
      runner.preview(project, "covariate-search", { basedOn: "0099", effects }),
    ).rejects.toThrow(/0099/);
  });

  test("the Agent sees the steps and the selected Model, not every candidate's fit", async () => {
    const search = (await project.listRuns()).find(
      (r) => r.tool.name === "covariate-search" && r.status === "succeeded",
    );
    const tool = tools.get("covariate-search");
    const view = tool?.agentView(search?.output) as Record<string, unknown>;
    expect(view).not.toHaveProperty("candidates");
    expect(view.selected).toBe((search?.output as CovariateSearchOutput).selected);
    expect((view.selectedModel as { name: string } | null)?.name).toBe(view.selected);
  });
});

describe.runIf(inject("fitAvailable"))(
  "covariate-search refusals",
  { timeout: SEARCH_TIMEOUT_MS },
  () => {
    test("refuses what cannot be searched before R fits anything", async () => {
      const { project, base } = await projectWithBase();
      const refusal = async (input: Record<string, unknown>) => {
        const run = await runner.run(project, "covariate-search", input);
        expect(run.status).toBe("failed");
        return run.error?.message ?? "";
      };
      expect(await refusal({ basedOn: "0099", effects: [WT_ON_CL] })).toMatch(/0099/);
      expect(await refusal({ basedOn: "0001", effects: [WT_ON_CL] })).toMatch(
        /did not fit a Model/,
      );
      expect(
        await refusal({ basedOn: base, effects: [{ ...WT_ON_CL, column: "HEIGHT" }] }),
      ).toMatch(/HEIGHT/);
      expect(await refusal({ basedOn: base, effects: [{ ...WT_ON_CL, parameter: "Q" }] })).toMatch(
        /effects\.0.*Q is not a parameter of this Model/,
      );

      const withWt = await runner.run(project, "fit-model", {
        model: { ...BASE_SPEC, covariates: [{ parameter: "CL", column: "WT", form: "power" }] },
      });
      expect(withWt.status, withWt.error?.message).toBe("succeeded");
      expect(await refusal({ basedOn: withWt.id, effects: [WT_ON_CL] })).toMatch(
        /already has an effect CL~WT/,
      );
      // A Custom Model has no Specification to add effects to.
      const fitted = await project.readRun(base);
      const custom = await project.recordRun(
        {
          tool: { name: "fit-custom-model", version: "0.1.0" },
          status: "succeeded",
          summary: "FOCEi fit of a Custom Model",
          startedAt: "2026-12-06T00:00:00Z",
          finishedAt: "2026-12-06T00:00:01Z",
          input: {},
          output: {
            fittedModel: {
              ...(fitted.output as { fittedModel: object }).fittedModel,
              custom: true,
              code: "function() {}",
            },
          },
          versions: { pkh: "0.0.0-test", r: null },
          datasetFingerprint: fitted.datasetFingerprint,
        },
        [],
      );
      expect(await refusal({ basedOn: custom.id, effects: [WT_ON_CL] })).toMatch(
        /is a Custom Model/,
      );

      // Nothing was fitted by the refused searches.
      const searches = (await project.listRuns()).filter((r) => r.tool.name === "covariate-search");
      expect(searches.every((r) => r.status === "failed" && r.runFiles.length === 0)).toBe(true);
      // A failed search is a failed fit in the Model History, under its base Model.
      const history = await readModelHistory(project);
      const refused = searches.find((r) => (r.input as { basedOn: string }).basedOn === base);
      expect(history.lines.find((l) => l.node.reference === refused?.id)?.parent).toBe(base);

      // A Dataset imported again makes the base Model's objective function
      // incomparable with new fits.
      const again = await runner.run(project, "import-dataset", {
        file: await simulate({ ...ORAL_COVARIATES, seed: 7 }),
        origin: "simulated",
        units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg", AGE: "year", SEX: "1" },
        route: "extravascular",
      });
      expect(again.status, again.error?.message).toBe("succeeded");
      expect(await refusal({ basedOn: base, effects: [WT_ON_CL] })).toMatch(
        /was fitted to another Dataset/,
      );
    });

    test("keeps the base Model's own effects and fits as it was fitted, its infusion duration included", async () => {
      // An infusion Dataset without DUR: the base Model was fitted with
      // infusionDuration, which the search takes from its Run.
      const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-covariates-")));
      const imported = await runner.run(project, "import-dataset", {
        file: await simulate(ONE_COMPARTMENT_INFUSION, { withoutDur: true }),
        origin: "simulated",
        units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
        route: "iv-infusion",
      });
      expect(imported.status, imported.error?.message).toBe("succeeded");
      const withWt = await runner.run(project, "fit-model", {
        model: {
          ...BASE_SPEC,
          structure: { compartments: 1, elimination: "linear" },
          parameters: { CL: { variability: {} }, VC: { variability: {} } },
          covariates: [{ parameter: "CL", column: "WT", form: "power" }],
        },
        infusionDuration: 2,
      });
      expect(withWt.status, withWt.error?.message).toBe("succeeded");
      const run = await runner.run(project, "covariate-search", {
        basedOn: withWt.id,
        effects: [{ parameter: "VC", column: "WT", form: "power" }],
        forward: 0.9,
      });
      const output = outputOf(run);
      // Only the listed effect is tested, forward and backward.
      for (const step of output.steps) expect(step.tests.map((t) => t.name)).toEqual(["VC~WT"]);
      const [first] = output.candidates;
      expect(first?.status === "succeeded" && first.specification.covariates?.length).toBe(2);
    });
  },
);

describe("covariate-search input", () => {
  test("refuses duplicate and fixed effects, and a backward level above the forward one", async () => {
    const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-covariates-")));
    const invalid = async (input: Record<string, unknown>) =>
      runner.run(project, "covariate-search", input).then(
        () => "",
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
    expect(
      await invalid({ basedOn: "0002", effects: [WT_ON_CL, { ...WT_ON_CL, form: "linear" }] }),
    ).toMatch(/CL~WT is listed more than once/);
    expect(
      await invalid({ basedOn: "0002", effects: [{ ...WT_ON_CL, initial: 0.75, fixed: true }] }),
    ).toMatch(/estimated, not fixed/);
    expect(
      await invalid({ basedOn: "0002", effects: [WT_ON_CL], forward: 0.01, backward: 0.05 }),
    ).toMatch(/backward level is at most the forward one/);
  });
});
