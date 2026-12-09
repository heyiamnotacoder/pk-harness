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
    });
    expect(custom.passed).toBe(false);
    expect(custom.aspects[0]).toMatchObject({ name: "Structure", actual: "Custom Model" });
    expect(custom.aspects.at(-2)).toMatchObject({ name: "VC (L)", actual: null });
  });
});
