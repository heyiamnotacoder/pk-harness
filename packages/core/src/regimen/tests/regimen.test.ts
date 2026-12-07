// Regimens, Exposure Targets and the simulated population, checked for their
// units and against the fitted Model before R simulates anything (D42).
import { describe, expect, test } from "vitest";
import {
  describeRegimen,
  describeTarget,
  exposureTarget,
  parseAucUnit,
  regimen,
  simulatedPopulation,
  simulationProblems,
  type SimulationModel,
  type SimulationRequest,
} from "../index.ts";

const IV: SimulationModel = {
  intravenous: true,
  units: { time: "h", concentration: "mg/L", amount: "mg" },
  covariates: [
    { column: "WT", unit: "kg" },
    { column: "SEX", unit: null },
  ],
  covarianceKept: true,
};

const Q12H = regimen.parse({
  name: "q12h",
  dose: { value: 1000, unit: "mg" },
  interval: { value: 12, unit: "h" },
});

const AUC24 = exposureTarget.parse({
  name: "auc24",
  metric: "auc",
  window: "last-24h",
  minimum: { value: 400, unit: "mg*h/L" },
  maximum: { value: 600, unit: "mg*h/L" },
});

const request = (changes: Partial<SimulationRequest> = {}): SimulationRequest => ({
  regimens: [Q12H],
  targets: [AUC24],
  population: simulatedPopulation.parse({ covariates: "dataset" }),
  ...changes,
});

const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((issue) => issue.message) ?? [];

describe("units", () => {
  test("AUC units are a concentration times a time, however written", () => {
    for (const text of ["mg*h/L", "mg·h/L", "mg/L*h", "h*mg/L", "ug × h / mL", "mg/L·min"]) {
      expect(parseAucUnit(text).concentration.dimension).toBe("concentration");
    }
    expect(parseAucUnit("mg*h/L")).toMatchObject({
      concentration: { symbol: "mg/L" },
      time: { symbol: "h" },
    });
    expect(() => parseAucUnit("mg/L")).toThrow(/not an AUC unit/);
    expect(() => parseAucUnit("mg*L")).toThrow(/not an AUC unit/);
  });

  test("each quantity has a unit of its kind", () => {
    const wrong = regimen.safeParse({
      name: "q12h",
      dose: { value: 1000, unit: "mg/L" },
      interval: { value: 12, unit: "mg" },
    });
    expect(messages(wrong)).toEqual([
      expect.stringMatching(/"mg\/L" is a concentration unit; expected a mass/),
      expect.stringMatching(/"mg" is a mass unit; expected a time/),
    ]);
    const auc = exposureTarget.safeParse({
      name: "auc",
      metric: "auc",
      minimum: { value: 400, unit: "mg/L" },
    });
    expect(messages(auc)).toEqual([expect.stringMatching(/not an AUC unit/)]);
  });

  test("a range target needs a bound", () => {
    expect(messages(exposureTarget.safeParse({ name: "c", metric: "cmin" }))).toEqual([
      "Give a minimum, a maximum or both.",
    ]);
  });
});

describe("checking a simulation against the Model", () => {
  test("accepts a request the Model can simulate", () => {
    expect(simulationProblems(request(), IV)).toEqual([]);
  });

  test("names are unique", () => {
    expect(simulationProblems(request({ regimens: [Q12H, Q12H] }), IV)).toEqual([
      "Two Regimens are named q12h: give each its own name.",
    ]);
  });

  test("infusions only for IV Models; R decides for Custom Models", () => {
    const infusion = { ...Q12H, infusionDuration: { value: 1, unit: "h" } };
    expect(
      simulationProblems(request({ regimens: [infusion] }), { ...IV, intravenous: false }),
    ).toEqual([
      "Regimen q12h gives infusions, but the Model absorbs its doses: leave infusionDuration out.",
    ]);
    expect(
      simulationProblems(request({ regimens: [infusion] }), { ...IV, intravenous: null }),
    ).toEqual([]);
  });

  test("mass and molar units are not mixed", () => {
    const molar = { ...Q12H, dose: { value: 1, unit: "mmol" } };
    expect(simulationProblems(request({ regimens: [molar] }), IV)).toEqual([
      "Regimen q12h gives doses in mmol, but the Model's doses are in mg: give a mass unit, since converting needs a molecular weight.",
    ]);
    const mic = exposureTarget.parse({
      name: "ft",
      metric: "time-above-mic",
      mics: [{ value: 1, unit: "umol/L" }],
      minimumPercent: 40,
    });
    expect(simulationProblems(request({ targets: [mic] }), IV)).toEqual([
      "Target ft uses umol/L, but the Model's concentrations are in mg/L: give a mass concentration, since converting needs a molecular weight.",
    ]);
  });

  test("covariates are resampled or stated for every column the Model uses, never guessed", () => {
    const stated = (covariates: unknown) =>
      request({ population: simulatedPopulation.parse({ covariates }) });
    expect(simulationProblems(stated({ WT: { value: 70, unit: "kg" }, SEX: 1 }), IV)).toEqual([]);
    expect(simulationProblems(stated({ WT: { value: 70, unit: "lb" } }), IV)).toEqual([
      'The Model uses SEX: give its value, or "dataset" to resample the Dataset\'s subjects. A covariate is never guessed.',
      expect.stringMatching(/^WT: Unrecognised unit "lb"/),
    ]);
    expect(
      simulationProblems(stated({ WT: 70, SEX: { value: 1, unit: "kg" }, AGE: 40 }), IV),
    ).toEqual([
      "WT is in kg: give its value with a unit.",
      "SEX is a coded column with no unit: give its code as a number.",
      "The Model does not use AGE; it uses WT, SEX. Leave AGE out.",
    ]);
    expect(simulationProblems(request({ population: simulatedPopulation.parse({}) }), IV)).toEqual([
      'The Model uses WT, SEX: set population.covariates to "dataset" to resample the Dataset\'s subjects, or give a value for each.',
    ]);
    expect(simulationProblems(request(), { ...IV, covariates: [] })).toEqual([
      "The Model uses no covariates: leave population.covariates out.",
    ]);
  });

  test("uncertainty needs the covariance matrix, and a call has a size limit", () => {
    expect(
      simulationProblems(request({ uncertainty: { replicates: 100 } }), {
        ...IV,
        covarianceKept: false,
      }),
    ).toEqual([expect.stringMatching(/^The fit's covariance step failed/)]);
    const big = request({
      regimens: [Q12H, { ...Q12H, name: "q8h" }],
      population: simulatedPopulation.parse({ subjects: 10_000, covariates: "dataset" }),
      uncertainty: { replicates: 100 },
    });
    expect(simulationProblems(big, IV)).toEqual([
      "That is 2000000 subject-simulations (Regimens × subjects × replicates); at most 1000000 are allowed in one call. Simulate fewer subjects, replicates or Regimens.",
    ]);
  });
});

describe("in words", () => {
  test("Regimens and targets read as written", () => {
    expect(
      describeRegimen({
        ...Q12H,
        infusionDuration: { value: 1, unit: "h" },
        loadingDose: { value: 2000, unit: "mg" },
        doses: 6,
      }),
    ).toBe("1000 mg every 12 h as 1 h infusions, first dose 2000 mg, 6 doses");
    expect(describeTarget(AUC24)).toBe(
      "AUC over the last 24 hours between 400 mg*h/L and 600 mg*h/L",
    );
    expect(
      describeTarget(
        exposureTarget.parse({
          name: "auc-mic",
          metric: "auc-mic",
          mics: [{ value: 1, unit: "mg/L" }],
          minimumRatio: 400,
          unboundFraction: 0.5,
        }),
      ),
    ).toBe("AUC/MIC over the last dosing interval at least 400 h, unbound fraction 0.5");
  });
});
