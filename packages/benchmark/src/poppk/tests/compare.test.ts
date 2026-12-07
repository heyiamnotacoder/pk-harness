// Comparing a fit with its references: each kind of quantity is read from the
// fit-model output on the scale the reference was published on, and judged
// by its tolerance; what cannot be read is reported, never passed.
import { expect, test } from "vitest";
import {
  compareFit,
  type FitResults,
  type ValidationCase,
  type ValidationCases,
} from "../index.ts";

const fit: FitResults = {
  parameters: [
    // CV 30% is a variance of log(1.09).
    { name: "CL", estimate: 1.6, unit: "L/h", se: 0.1, variability: { cv: 30 } },
    { name: "VC", estimate: 31, unit: "L", se: 0.05, variability: null },
  ],
  covariateEffects: [
    { parameter: "CL", column: "WT", level: null, estimate: 0.8, se: 0.1 },
    { parameter: "VC", column: "LOWAPGR", level: 1, estimate: Math.log(1.16), se: 0.07 },
  ],
  residualError: {
    additive: { estimate: 0.74, unit: "mg/L", rse: 10 },
    proportional: { estimate: 0.115, rse: 5 },
  },
  fittedModel: { objectiveFunction: 586.3, aic: 359.5, estimatedParameters: 8 },
};

const tolerances: ValidationCases["tolerances"] = {
  se: { standardErrors: 1, reason: "r" },
  estimate: { estimateStandardErrors: 3, reason: "r" },
  relative: { relative: 0.05, reason: "r" },
  absolute: { absolute: 2, reason: "r" },
};

function compare(references: ValidationCase["references"]) {
  const c: ValidationCase = {
    id: "case",
    description: "",
    dataset: { file: "data.csv", origin: "public", units: {} },
    fit: {},
    references,
  };
  return compareFit(c, tolerances, fit);
}

test("each kind of quantity is read on the reference's scale", () => {
  const rows = compare([
    {
      quantity: { kind: "typical", parameter: "CL", unit: "L/h" },
      value: 1.6,
      source: "s",
      tolerance: "relative",
    },
    {
      quantity: { kind: "variance", parameter: "CL" },
      value: Math.log(1.09),
      source: "s",
      tolerance: "relative",
    },
    {
      quantity: { kind: "covariate", parameter: "CL", column: "WT", as: "theta" },
      value: 0.8,
      source: "s",
      tolerance: "relative",
    },
    {
      quantity: {
        kind: "covariate",
        parameter: "VC",
        column: "LOWAPGR",
        level: 1,
        as: "fractional-change",
      },
      value: 0.16,
      source: "s",
      tolerance: "relative",
    },
    {
      quantity: { kind: "residual", part: "additive", as: "sd", unit: "mg/L" },
      value: 0.74,
      source: "s",
      tolerance: "relative",
    },
    {
      quantity: { kind: "residual", part: "proportional", as: "variance" },
      value: 0.115 ** 2,
      source: "s",
      tolerance: "relative",
    },
    {
      quantity: { kind: "objective", as: "ofv" },
      value: 586.3,
      source: "s",
      tolerance: "relative",
    },
    // −2LL = AIC − 2 × estimated parameters.
    {
      quantity: { kind: "objective", as: "minus-2ll" },
      value: 343.5,
      source: "s",
      tolerance: "relative",
    },
  ]);
  expect(rows.map((r) => [r.quantity, r.within])).toEqual([
    ["CL (L/h)", true],
    ["ω² of CL", true],
    ["WT on CL", true],
    ["LOWAPGR = 1 on VC, as a fractional change", true],
    ["additive error SD (mg/L)", true],
    ["proportional error variance", true],
    ["objective function", true],
    ["−2 log-likelihood", true],
  ]);
  for (const row of rows) expect(row.difference).toBeCloseTo(0, 10);
});

test("each tolerance measures the difference its own way", () => {
  const [se, estimate, relative, absolute, logScale] = compare([
    // |1.6 − 1.5| = 0.1 is 0.5 of the reference's SE 0.2.
    {
      quantity: { kind: "typical", parameter: "CL", unit: "L/h" },
      value: 1.5,
      se: 0.2,
      source: "s",
      tolerance: "se",
    },
    // |0.8 − 0.75| = 0.05 is 0.5 of the estimate's SE 0.1.
    {
      quantity: { kind: "covariate", parameter: "CL", column: "WT", as: "theta" },
      value: 0.75,
      source: "s",
      tolerance: "estimate",
    },
    {
      quantity: { kind: "typical", parameter: "VC", unit: "L" },
      value: 30,
      source: "s",
      tolerance: "relative",
    },
    { quantity: { kind: "objective", as: "ofv" }, value: 590, source: "s", tolerance: "absolute" },
    // A typical value against its estimate's SE on the log scale: |log(31/35)| / 0.05 ≈ 2.43.
    {
      quantity: { kind: "typical", parameter: "VC", unit: "L" },
      value: 35,
      source: "s",
      tolerance: "estimate",
    },
  ]);
  expect(se).toMatchObject({ measure: "reference standard errors", allowed: 1, within: true });
  expect(se?.difference).toBeCloseTo(0.5);
  expect(estimate).toMatchObject({ measure: "estimate standard errors", allowed: 3, within: true });
  expect(estimate?.difference).toBeCloseTo(0.5);
  expect(relative).toMatchObject({ measure: "relative", allowed: 0.05, within: true });
  expect(relative?.difference).toBeCloseTo(1 / 30);
  expect(absolute).toMatchObject({ measure: "absolute", allowed: 2, within: false });
  expect(absolute?.difference).toBeCloseTo(3.7);
  expect(logScale?.difference).toBeCloseTo(Math.abs(Math.log(31 / 35)) / 0.05);
  expect(logScale?.within).toBe(true);
});

test("a residual SD's own standard error comes from its RSE", () => {
  const [row] = compare([
    // SE = 0.115 × 5% = 0.00575; |0.115 − 0.1| / 0.00575 ≈ 2.61.
    {
      quantity: { kind: "residual", part: "proportional", as: "sd" },
      value: 0.1,
      source: "s",
      tolerance: "estimate",
    },
  ]);
  expect(row?.difference).toBeCloseTo(0.015 / 0.00575);
});

test("what the fit does not give, or gives in another unit, fails with the reason", () => {
  const rows = compare([
    {
      quantity: { kind: "typical", parameter: "KA", unit: "1/h" },
      value: 1,
      source: "s",
      tolerance: "relative",
    },
    {
      quantity: { kind: "typical", parameter: "VC", unit: "mL" },
      value: 31000,
      source: "s",
      tolerance: "relative",
    },
    {
      quantity: { kind: "variance", parameter: "VC" },
      value: 0.1,
      source: "s",
      tolerance: "relative",
    },
    {
      quantity: { kind: "covariate", parameter: "CL", column: "AGE", as: "theta" },
      value: 0.1,
      source: "s",
      tolerance: "relative",
    },
  ]);
  expect(rows.map((r) => [r.actual, r.within, r.note])).toEqual([
    [null, false, "The fit has no typical value of KA."],
    [null, false, "The fit gives VC in L, not mL."],
    [null, false, "The fit estimated no variability on VC."],
    [null, false, "The fit has no effect of AGE on CL."],
  ]);
});
