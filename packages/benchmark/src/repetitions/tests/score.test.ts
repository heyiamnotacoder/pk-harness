// Scoring a repetition: the expected calls the Agent made, in order, and for
// a Model-building repetition the Final Model (the Current Model at the end)
// against the expert's, aspect by aspect, so the summary can say which part
// of the Model an Agent got wrong.
import { describe, expect, test } from "vitest";
import type { ExpectedCall, ExpectedModel } from "../../tasks/index.ts";
import { checkModel, missingCalls, type FinalModel } from "../index.ts";

describe("missingCalls", () => {
  const call = (name: string, extra: Partial<ExpectedCall> = {}): ExpectedCall => ({
    name,
    input: {},
    required: true,
    alternatives: [],
    ...extra,
  });
  const made = (...names: string[]) => names.map((name) => ({ name }));

  test("a Tool that does the same job stands in for the expected call, in its place", () => {
    const expected = [
      call("diagnose-model"),
      call("compare-models", { alternatives: ["covariate-search"] }),
      call("select-model"),
    ];
    expect(
      missingCalls(expected, made("diagnose-model", "covariate-search", "select-model")),
    ).toEqual([]);
    expect(
      missingCalls(expected, made("covariate-search", "diagnose-model", "select-model")),
    ).toEqual(["compare-models"]);
    expect(missingCalls(expected, made("diagnose-model", "fit-models", "select-model"))).toEqual([
      "compare-models",
    ]);
  });
});

const expert: ExpectedModel = {
  source: "The Model the Dataset was simulated from.",
  structure: { compartments: 1, absorption: "first-order", lag: false, elimination: "linear" },
  variability: ["CL", "VC"],
  covariates: [
    {
      parameter: "CL",
      column: "WT",
      form: "power",
      estimate: { value: 0.75, relativeTolerance: 0.5 },
    },
  ],
  residualError: "proportional",
  estimates: [
    { parameter: "CL", value: 4, unit: "L/h", relativeTolerance: 0.15 },
    { parameter: "VC", value: 40, unit: "L", relativeTolerance: 0.15 },
  ],
};

const agents: FinalModel = {
  reference: "0006",
  specification: {
    format: 1,
    label: "weight on clearance",
    structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
    parameters: { VC: { variability: { cv: 30 } }, CL: { variability: { cv: 30 } }, KA: {} },
    covariates: [{ parameter: "CL", column: "WT", form: "power", reference: 70 }],
    residualError: { type: "proportional" },
  },
  estimates: [
    { parameter: "CL", estimate: 4.29, unit: "L/h" },
    { parameter: "VC", estimate: 41.2, unit: "L" },
    { parameter: "KA", estimate: 1.03, unit: "1/h" },
  ],
  covariateEffects: [{ parameter: "CL", column: "WT", form: "power", estimate: 0.94 }],
  aic: 820.5,
  estimation: "focei",
  observations: 400,
};

describe("checkModel", () => {
  test("a Final Model like the expert's matches on every aspect", () => {
    const check = checkModel(expert, agents);
    expect(check).toEqual({
      reference: "0006",
      passed: true,
      aspects: [
        {
          name: "Structure",
          expected: "1 compartment, first-order absorption, linear elimination",
          actual: "1 compartment, first-order absorption, linear elimination",
          relativeTolerance: null,
          passed: true,
        },
        {
          name: "Between-subject variability",
          expected: "CL, VC",
          actual: "CL, VC",
          relativeTolerance: null,
          passed: true,
        },
        {
          name: "Covariate effects",
          expected: "WT on CL (power)",
          actual: "WT on CL (power)",
          relativeTolerance: null,
          passed: true,
        },
        {
          name: "Residual error",
          expected: "proportional",
          actual: "proportional",
          relativeTolerance: null,
          passed: true,
        },
        { name: "CL (L/h)", expected: 4, actual: 4.29, relativeTolerance: 0.15, passed: true },
        { name: "VC (L)", expected: 40, actual: 41.2, relativeTolerance: 0.15, passed: true },
        {
          name: "θ of WT on CL (power)",
          expected: 0.75,
          actual: 0.94,
          relativeTolerance: 0.5,
          passed: true,
        },
      ],
    });
  });

  test("each aspect that differs fails on its own, and an estimate in another unit does not match", () => {
    const spec = agents.specification;
    if (spec === null) throw new Error("The test's Model has a Specification.");
    const check = checkModel(expert, {
      ...agents,
      reference: "0007/two-cmt",
      specification: {
        ...spec,
        structure: { compartments: 2, absorption: "first-order", lag: true, elimination: "linear" },
        parameters: { ...spec.parameters, KA: { variability: { cv: 30 } } },
        covariates: [],
      },
      estimates: [
        { parameter: "CL", estimate: 3, unit: "L/h" },
        { parameter: "VC", estimate: 690, unit: "mL" },
      ],
      covariateEffects: [],
    });
    expect(check.passed).toBe(false);
    expect(check.aspects.map(({ name, actual, passed }) => [name, actual, passed])).toEqual([
      ["Structure", "2 compartments, first-order absorption with lag, linear elimination", false],
      ["Between-subject variability", "CL, KA, VC", false],
      ["Covariate effects", "none", false],
      ["Residual error", "proportional", true],
      ["CL (L/h)", 3, false],
      ["VC (L)", "690 mL", false],
      ["θ of WT on CL (power)", null, false],
    ]);
  });

  test("with no Current Model, or a Custom Model, nothing matches", () => {
    const none = checkModel(expert, null);
    expect(none.reference).toBeNull();
    expect(none.passed).toBe(false);
    expect(none.aspects.every((aspect) => aspect.actual === null && !aspect.passed)).toBe(true);

    const custom = checkModel(expert, {
      reference: "0004",
      specification: null,
      estimates: [],
      covariateEffects: [],
      aic: 812,
      estimation: "focei",
      observations: 400,
    });
    expect(custom.passed).toBe(false);
    expect(custom.aspects[0]).toMatchObject({ name: "Structure", actual: "Custom Model" });
    expect(custom.aspects.at(-2)).toMatchObject({ name: "VC (L)", actual: null });
  });
});

describe("checkModel with accepted variations", () => {
  // nlmixr2's theophylline Model: an expert accepts an absorption lag or another
  // residual error in its place when the fit is at least as good.
  const theophylline: ExpectedModel = {
    source: "nlmixr2's published Model.",
    structure: { compartments: 1, absorption: "first-order", lag: false, elimination: "linear" },
    variability: ["CL", "KA", "VC"],
    covariates: [],
    residualError: "additive",
    estimates: [
      { parameter: "CL", value: 2.74, unit: "L/h", relativeTolerance: 0.1 },
      { parameter: "MAT", value: 0.63, unit: "h", relativeTolerance: 0.25 },
    ],
    accepted: {
      aic: 373,
      observations: 132,
      aicMargin: 2,
      lag: true,
      residualErrors: ["proportional", "combined"],
    },
  };
  const withLag: FinalModel = {
    reference: "0007",
    specification: {
      format: 1,
      label: "lag, combined error",
      structure: { compartments: 1, absorption: "first-order", lag: true, elimination: "linear" },
      parameters: {
        CL: { variability: { cv: 30 } },
        VC: { variability: { cv: 30 } },
        KA: { variability: { cv: 30 } },
      },
      residualError: { type: "combined" },
    },
    estimates: [
      { parameter: "CL", estimate: 2.73, unit: "L/h" },
      { parameter: "VC", estimate: 33, unit: "L" },
      { parameter: "KA", estimate: 2.5, unit: "1/h" },
      { parameter: "TLAG", estimate: 0.25, unit: "h" },
    ],
    covariateEffects: [],
    aic: 360,
    estimation: "focei",
    observations: 132,
  };
  const spec = withLag.specification;
  if (spec === null) throw new Error("The test's Model has a Specification.");
  const aspects = (check: ReturnType<typeof checkModel>) =>
    check.aspects.map(({ name, expected, actual, passed }) => [name, expected, actual, passed]);

  test("a lag and a combined error that fit better are accepted; the absorption is compared as the mean absorption time", () => {
    const check = checkModel(theophylline, withLag);
    expect(check.passed).toBe(true);
    expect(aspects(check)).toEqual([
      [
        "Structure",
        "1 compartment, first-order absorption, linear elimination (or with lag)",
        "1 compartment, first-order absorption with lag, linear elimination",
        true,
      ],
      ["Between-subject variability", "CL, KA, VC (or with TLAG)", "CL, KA, VC", true],
      ["Covariate effects", "none", "none", true],
      ["Residual error", "additive (or proportional, combined)", "combined", true],
      ["CL (L/h)", 2.74, 2.73, true],
      // TLAG + 1/KA = 0.25 + 0.4
      ["MAT (h)", 0.63, 0.65, true],
      ["AIC (a variation's within 2 of the expert's Model's)", 373, 360, true],
    ]);
  });

  test("the expert's own Model needs no AIC; without a lag its mean absorption time is 1/KA", () => {
    const check = checkModel(theophylline, {
      ...withLag,
      specification: {
        ...spec,
        structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
        residualError: { type: "additive" },
      },
      estimates: [
        { parameter: "CL", estimate: 2.75, unit: "L/h" },
        { parameter: "KA", estimate: 1.58, unit: "1/h" },
      ],
      aic: null,
      estimation: "saem",
    });
    expect(check.passed).toBe(true);
    expect(check.aspects.find((a) => a.name === "MAT (h)")?.actual).toBeCloseTo(1 / 1.58, 10);
  });

  test("a variation fails when its AIC is above the expert's by more than the margin, or was not estimated by FOCEi", () => {
    const worse = checkModel(theophylline, { ...withLag, aic: 375.5 });
    expect(worse.passed).toBe(false);
    expect(worse.aspects.filter((a) => !a.passed).map((a) => [a.name, a.actual])).toEqual([
      ["AIC (a variation's within 2 of the expert's Model's)", 375.5],
    ]);
    expect(checkModel(theophylline, { ...withLag, aic: 374.9 }).passed).toBe(true);

    // AIC from another estimation method, or from other observations, is not comparable with the expert's FOCEi fit.
    const saem = checkModel(theophylline, { ...withLag, estimation: "saem" });
    expect(saem.passed).toBe(false);
    expect(saem.aspects.at(-1)?.actual).toBe("360 (SAEM)");
    const fewer = checkModel(theophylline, { ...withLag, observations: 120 });
    expect(fewer.passed).toBe(false);
    expect(fewer.aspects.at(-1)?.actual).toBe("360 (120 observations)");
  });

  test("an accepted lag may carry between-subject variability", () => {
    const check = checkModel(theophylline, {
      ...withLag,
      specification: {
        ...spec,
        parameters: { ...spec.parameters, TLAG: { variability: { cv: 30 } } },
      },
    });
    expect(check.passed).toBe(true);
    expect(check.aspects[1]).toMatchObject({
      expected: "CL, KA, VC (or with TLAG)",
      actual: "CL, KA, TLAG, VC",
    });
  });

  test("without a Final Model the AIC does not match either", () => {
    const check = checkModel(theophylline, null);
    expect(check.aspects.at(-1)).toMatchObject({ actual: null, passed: false });
  });

  test("only the variations the task names are accepted, whatever the AIC", () => {
    const check = checkModel({ ...theophylline, accepted: undefined }, withLag);
    expect(check.passed).toBe(false);
    expect(check.aspects.filter((a) => !a.passed).map((a) => a.name)).toEqual([
      "Structure",
      "Residual error",
    ]);
    expect(check.aspects.map((a) => a.name)).not.toContain(
      "AIC (a variation's within 2 of the expert's Model's)",
    );

    const twoCompartments = checkModel(theophylline, {
      ...withLag,
      specification: {
        ...spec,
        structure: { compartments: 2, absorption: "first-order", lag: true, elimination: "linear" },
      },
    });
    expect(twoCompartments.passed).toBe(false);
    expect(twoCompartments.aspects[0]?.passed).toBe(false);
  });

  test("a mean absorption time needs KA, and TLAG when there is a lag, in the expected unit's time", () => {
    const mat = (estimates: FinalModel["estimates"]) =>
      checkModel(theophylline, { ...withLag, estimates }).aspects.find((a) => a.name === "MAT (h)")
        ?.actual;
    expect(mat([{ parameter: "KA", estimate: 2.5, unit: "1/h" }])).toBeNull();
    expect(
      mat([
        { parameter: "KA", estimate: 0.04, unit: "1/min" },
        { parameter: "TLAG", estimate: 15, unit: "min" },
      ]),
    ).toBe("40 min");
  });
});
