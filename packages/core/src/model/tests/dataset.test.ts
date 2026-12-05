// A Specification checked against the Dataset it is to be fitted to, before R
// fits anything: the route recorded at import, covariate columns, and units
// that R could not convert without a molecular weight.
import { describe, expect, test } from "vitest";
import {
  checkAgainstDataset,
  describeModel,
  modelSpecification,
  type ModelDataset,
} from "../index.ts";

const ORAL: ModelDataset = {
  route: "extravascular",
  units: { time: "h", concentration: "mg/L", dose: "mg" },
  covariates: ["WT", "SEX"],
};

const spec = (changes: Record<string, unknown> = {}) =>
  modelSpecification.parse({
    format: 1,
    structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
    parameters: { CL: { variability: {} }, VC: { variability: {} }, KA: {} },
    covariates: [{ parameter: "CL", column: "WT", form: "power" }],
    residualError: { type: "proportional" },
    ...changes,
  });

describe("checking a Specification against the Dataset", () => {
  test("accepts a Model that fits the Dataset", () => {
    expect(checkAgainstDataset(spec(), ORAL)).toEqual([]);
  });

  test("needs the route recorded at import, and absorption that agrees with it", () => {
    expect(checkAgainstDataset(spec(), { ...ORAL, route: null })).toEqual([
      "The Dataset has no recorded route. Import it again, saying how the doses were given (extravascular, iv-bolus or iv-infusion).",
    ]);
    expect(checkAgainstDataset(spec(), { ...ORAL, route: "iv-bolus" })).toEqual([
      "The Dataset's doses are iv-bolus, so the Model has no absorption: leave structure.absorption out.",
    ]);
    const iv = spec({
      structure: { compartments: 1, elimination: "linear" },
      parameters: { CL: {}, VC: {} },
    });
    expect(checkAgainstDataset(iv, ORAL)).toEqual([
      "The Dataset's doses are extravascular, so the Model needs absorption: first-order or zero-order.",
    ]);
  });

  test("uses only the Dataset's covariate columns", () => {
    const effects = [
      { parameter: "CL", column: "CRCL", form: "linear" },
      { parameter: "VC", column: "DV", form: "power" },
    ];
    expect(checkAgainstDataset(spec({ covariates: effects }), ORAL)).toEqual([
      "CRCL is not a covariate of the Dataset, whose covariates are WT and SEX.",
      "DV is not a covariate of the Dataset, whose covariates are WT and SEX.",
    ]);
    expect(checkAgainstDataset(spec(), { ...ORAL, covariates: [] })).toEqual([
      "WT is not a covariate of the Dataset, which has none.",
    ]);
  });

  test("refuses doses and concentrations that are not both mass or both molar", () => {
    expect(
      checkAgainstDataset(spec(), { ...ORAL, units: { ...ORAL.units, concentration: "nmol/L" } }),
    ).toEqual([
      "The dose is in mg (mass) but concentrations are in nmol/L (molar); converting between mass and molar units needs a molecular weight, which pk-harness does not apply. Give doses and concentrations both in mass or both in molar units.",
    ]);
  });

  test("refuses units that would need a molecular weight", () => {
    const michaelisMenten = spec({
      structure: { compartments: 1, absorption: "first-order", elimination: "michaelis-menten" },
      parameters: {
        VMAX: { initial: { value: 10, unit: "umol/h" } },
        KM: { initial: { value: 2, unit: "umol/L" } },
        VC: {},
        KA: {},
      },
      covariates: [],
      residualError: { type: "additive", additive: { value: 0.1, unit: "nmol/L" } },
    });
    expect(checkAgainstDataset(michaelisMenten, ORAL)).toEqual([
      "VMAX is in umol/h, a molar unit, but doses are in mg: give it in a mass unit per time, such as mg/h.",
      "KM is in umol/L, a molar unit, but concentrations are in mg/L: give it in a mass concentration, such as mg/L.",
      "The additive error is in nmol/L, a molar unit, but concentrations are in mg/L: give it in a mass concentration, such as mg/L.",
    ]);
  });
});

describe("a Model in words", () => {
  test("names structure, variability, correlations, covariates and error", () => {
    expect(
      describeModel(
        spec({
          structure: {
            compartments: 2,
            absorption: "first-order",
            lag: true,
            elimination: "linear",
          },
          parameters: {
            CL: { variability: {} },
            VC: { variability: {} },
            Q: {},
            VP: {},
            KA: { variability: {} },
            TLAG: {},
          },
          correlations: [["CL", "VC"]],
          covariates: [
            { parameter: "CL", column: "WT", form: "power" },
            { parameter: "VC", column: "SEX", form: "categorical", reference: 0 },
          ],
          residualError: { type: "combined" },
        }),
      ),
    ).toBe(
      "Two-compartment Model with first-order absorption, an absorption lag and linear elimination; between-subject variability on CL, VC and KA (CL with VC correlated); covariate effects of WT on CL (power) and SEX on VC (categorical); combined residual error.",
    );
    expect(describeModel(spec({ parameters: { CL: {}, VC: {}, KA: {} }, covariates: [] }))).toBe(
      "One-compartment Model with first-order absorption and linear elimination; no between-subject variability; no covariate effects; proportional residual error.",
    );
  });
});
