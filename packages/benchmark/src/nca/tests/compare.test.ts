import { describe, expect, test } from "vitest";
import { compareNca, parseTable, type NcaSubject } from "../index.ts";

const TOLERANCE = { relative: 1e-6, reason: "WinNonlin prints about ten significant digits." };

/** One subject as the nca Tool reports it, for 100 mg. */
const subject = (id: number, overrides: Partial<NcaSubject> = {}): NcaSubject => ({
  id,
  cmax: 12,
  tmax: 2,
  lambdaZ: 0.0866,
  halfLife: 8,
  auclast: 97,
  aucinf: 120,
  aucPctExtrap: 19.2,
  cl: 0.8,
  vz: 9.6,
  lambdaZFit: { points: 3, firstTime: 4, lastTime: 24, adjRSquared: 1 },
  ...overrides,
});

const table = parseTable(
  [
    "Subject,Cmax,Tmax,No_points_lambda_z,Lambda_z_lower,Lambda_z_upper,Rsq_adjusted,Lambda_z,HL_Lambda_z,AUClast,AUCINF_obs,AUC_.Extrap_obs,Cl_F_obs,Vz_F_obs",
    "1,12,2,3,4,24,1,0.0866,8,97,120,19.2,1.6,19.2",
  ].join("\n"),
);

describe("compareNca", () => {
  test("rescales CL and Vz to the reference's dose and finds every parameter's column", () => {
    // The reference used 200 mg; the subject had 100 mg, so its CL and Vz double.
    const comparisons = compareNca([subject(1)], table, new Map([[1, 100]]), 200, TOLERANCE);
    expect(comparisons.map((c) => [c.parameter, c.column, c.within])).toEqual([
      ["Cmax", "Cmax", true],
      ["Tmax", "Tmax", true],
      ["λz points", "No_points_lambda_z", true],
      ["λz first time", "Lambda_z_lower", true],
      ["λz last time", "Lambda_z_upper", true],
      ["Adjusted R²", "Rsq_adjusted", true],
      ["λz", "Lambda_z", true],
      ["Half-life", "HL_Lambda_z", true],
      ["AUClast", "AUClast", true],
      ["AUCinf", "AUCINF_obs", true],
      ["AUC %extrapolated", "AUC_.Extrap_obs", true],
      ["CL", "Cl_F_obs", true],
      ["Vz", "Vz_F_obs", true],
    ]);
    expect(comparisons.find((c) => c.parameter === "CL")).toMatchObject({
      actual: 1.6,
      reference: 1.6,
      difference: 0,
    });
  });

  test("an exact parameter must be equal; a relative one within the tolerance", () => {
    const comparisons = compareNca(
      [subject(1, { tmax: 2.0000001, auclast: 97 * (1 + 5e-7), aucinf: 120 * (1 + 2e-6) })],
      table,
      new Map([[1, 100]]),
      null,
      TOLERANCE,
    );
    const outside = comparisons.filter((c) => !c.within).map((c) => c.parameter);
    // CL and Vz are not rescaled without a reference dose, so they differ too.
    expect(outside).toEqual(["Tmax", "AUCinf", "CL", "Vz"]);
    expect(comparisons.find((c) => c.parameter === "AUClast")?.difference).toBeCloseTo(5e-7, 12);
  });

  test("a subject only the Tool reports fails; a value neither reports agrees", () => {
    const comparisons = compareNca(
      [subject(1, { lambdaZ: null }), subject(2)],
      parseTable(
        "Subject,Cmax,Tmax,No_points_lambda_z,Lambda_z_lower,Lambda_z_upper,Rsq_adjusted,Lambda_z,HL_Lambda_z,AUClast,AUCINF_obs,AUC_.Extrap_obs,Cl_F_obs,Vz_F_obs\n1,12,2,3,4,24,1,,8,97,120,19.2,0.8,9.6",
      ),
      new Map(),
      null,
      TOLERANCE,
    );
    expect(comparisons.filter((c) => !c.within).map((c) => [c.subject, c.parameter])).toEqual([
      [2, "Subject"],
    ]);
  });

  test("a subject the Tool did not report fails every parameter", () => {
    const comparisons = compareNca([], table, new Map(), null, TOLERANCE);
    expect(comparisons).toHaveLength(13);
    expect(comparisons.every((c) => !c.within && c.actual === null && c.difference === null)).toBe(
      true,
    );
  });
});
