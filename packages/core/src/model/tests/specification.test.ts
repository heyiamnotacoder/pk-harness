// The Model Specification (format 1, D16): which parameters each structure
// needs, units of the right dimension, and the rules that tie variability,
// correlations, covariates and residual error together.
import { describe, expect, test } from "vitest";
import { z } from "zod";
import {
  covariateEffect,
  modelParameters,
  modelSpecification,
  withCovariateEffects,
  type ModelSpecification,
  type ModelStructure,
} from "../index.ts";

/** A two-compartment Model with first-order absorption and a lag, as in the spec issue. */
const TWO_COMPARTMENT = {
  format: 1,
  label: "Two compartments, weight on CL",
  structure: { compartments: 2, absorption: "first-order", lag: true, elimination: "linear" },
  parameters: {
    CL: { initial: { value: 5, unit: "L/h" }, variability: { cv: 30 } },
    VC: { variability: { cv: 30 } },
    Q: {},
    VP: {},
    KA: { variability: {} },
    TLAG: { initial: { value: 0.5, unit: "h" }, fixed: true },
  },
  correlations: [["CL", "VC"]],
  covariates: [
    {
      parameter: "CL",
      column: "WT",
      form: "power",
      reference: "median",
      initial: 0.75,
      fixed: true,
    },
  ],
  residualError: { type: "combined" },
};

/** Every problem the schema reports, as "path: message". */
function problems(spec: unknown): string[] {
  const result = modelSpecification.safeParse(spec);
  if (result.success) return [];
  return result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
}

/** A copy of the two-compartment Model with some fields replaced. */
function variant(changes: Record<string, unknown>): unknown {
  return { ...TWO_COMPARTMENT, ...changes };
}

describe("the parameters a structure needs", () => {
  test.each<[ModelStructure, string[]]>([
    [{ compartments: 1, elimination: "linear" }, ["CL", "VC"]],
    [
      { compartments: 2, absorption: "first-order", elimination: "linear" },
      ["CL", "VC", "Q", "VP", "KA"],
    ],
    [
      { compartments: 3, absorption: "zero-order", lag: true, elimination: "michaelis-menten" },
      ["VMAX", "KM", "VC", "Q", "VP", "Q2", "VP2", "D1", "TLAG"],
    ],
  ])("%j needs %j", (structure, names) => {
    expect(modelParameters(structure)).toEqual(names);
  });
});

describe("a Model Specification", () => {
  test("accepts the example from the milestone 3 spec", () => {
    expect(problems(TWO_COMPARTMENT)).toEqual([]);
    const spec: ModelSpecification = modelSpecification.parse(TWO_COMPARTMENT);
    expect(spec.structure.lag).toBe(true);
  });

  test("needs exactly the structure's parameters", () => {
    const parameters: Record<string, unknown> = { ...TWO_COMPARTMENT.parameters, VMAX: {} };
    delete parameters.VP;
    expect(problems(variant({ parameters }))).toEqual([
      "parameters.VP: A two-compartment Model with first-order absorption, an absorption lag and linear elimination needs VP.",
      "parameters.VMAX: VMAX is not a parameter of a two-compartment Model with first-order absorption, an absorption lag and linear elimination, which has CL, VC, Q, VP, KA and TLAG.",
    ]);
  });

  test("checks the dimension of every initial value's unit", () => {
    const parameters = {
      ...TWO_COMPARTMENT.parameters,
      CL: { initial: { value: 5, unit: "L" }, variability: {} },
      KA: { initial: { value: 1, unit: "1/h" } },
      TLAG: { initial: { value: 0.5, unit: "mg" }, fixed: true },
    };
    expect(problems(variant({ parameters }))).toEqual([
      'parameters.CL.initial.unit: "L" is a volume unit; expected a flow unit such as mL/min, L/h.',
      'parameters.TLAG.initial.unit: "mg" is a mass unit; expected a time unit such as h, min, d.',
    ]);
  });

  test("fixes only parameters with an initial value", () => {
    const parameters = { ...TWO_COMPARTMENT.parameters, Q: { fixed: true } };
    expect(problems(variant({ parameters }))).toEqual([
      "parameters.Q: A fixed parameter needs its initial value.",
    ]);
  });

  test("leaves absorption out of an IV Model, and a lag needs absorption", () => {
    const structure = { compartments: 1, lag: true, elimination: "linear" };
    expect(problems(variant({ structure, parameters: { CL: {}, VC: {} } }))).toEqual([
      "structure.lag: Only a Model with absorption can have an absorption lag.",
      "correlations.0: CL and VC have no variability to correlate.",
    ]);
  });

  test("correlates only distinct parameters that both have variability, once", () => {
    expect(
      problems(
        variant({
          correlations: [
            ["CL", "Q"],
            ["CL", "VC"],
            ["VC", "CL"],
            ["CL", "CL"],
          ],
        }),
      ),
    ).toEqual([
      "correlations.0: Q has no variability to correlate.",
      "correlations.2: CL and VC are already correlated.",
      "correlations.3: A parameter cannot be correlated with itself.",
    ]);
  });

  test("checks covariate effects: their parameter, reference and repeats", () => {
    const covariates = [
      { parameter: "KM", column: "WT", form: "power" },
      { parameter: "CL", column: "SEX", form: "categorical", reference: "median" },
      { parameter: "VC", column: "WT", form: "linear", reference: 70 },
      { parameter: "VC", column: "WT", form: "power", reference: 70 },
    ];
    expect(problems(variant({ covariates }))).toEqual([
      "covariates.0.parameter: KM is not a parameter of this Model.",
      "covariates.1.reference: A categorical covariate needs the code of its reference category, not the median.",
      "covariates.3: VC already has an effect of WT.",
    ]);
  });

  test("gives residual error initial values only for the parts its type has", () => {
    expect(
      problems(
        variant({
          residualError: { type: "proportional", additive: { value: 0.1, unit: "mg/L" } },
        }),
      ),
    ).toEqual(["residualError.additive: A proportional error model has no additive part."]);
    expect(
      problems(
        variant({ residualError: { type: "additive", additive: { value: 0.1, unit: "h" } } }),
      ),
    ).toEqual([
      'residualError.additive.unit: "h" is a time unit; expected a concentration unit such as mg/L, ug/mL, ng/mL, umol/L.',
    ]);
  });

  test("has a JSON Schema for the Agent's Tool input", () => {
    const schema = z.toJSONSchema(modelSpecification, { io: "input" });
    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["format", "structure", "parameters", "residualError"]);
  });

  test("refuses fields it does not know and another format", () => {
    expect(problems(variant({ format: 2, bioavailability: {} }))).toEqual([
      "format: Invalid input: expected 1",
      ': Unrecognized key: "bioavailability"',
    ]);
  });
});

describe("covariate effects on their own", () => {
  const BASE = modelSpecification.parse(variant({ covariates: undefined }));

  test("are written as a Specification writes them", () => {
    expect(covariateEffect.parse({ parameter: "CL", column: "WT", form: "power" })).toEqual({
      parameter: "CL",
      column: "WT",
      form: "power",
    });
    expect(covariateEffect.safeParse({ parameter: "CL", column: "WT" }).success).toBe(false);
  });

  test("are added to a Specification after its own, which is checked again", () => {
    const wt = { parameter: "CL", column: "WT", form: "power" } as const;
    const age = { parameter: "VC", column: "AGE", form: "linear", reference: 40 } as const;
    expect(withCovariateEffects(withCovariateEffects(BASE, [wt]), [age]).covariates).toEqual([
      wt,
      age,
    ]);
    expect(withCovariateEffects(BASE, []).covariates).toBeUndefined();
    expect(() => withCovariateEffects(withCovariateEffects(BASE, [wt]), [wt])).toThrow(
      /CL already has an effect of WT/,
    );
  });
});
