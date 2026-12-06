// Nesting by covariate effects (D14, and M6's stepwise covariate search): when
// one Specification equals another plus covariate effects, the likelihood-ratio
// test applies with as many degrees of freedom as the effects add.
import { describe, expect, test } from "vitest";
import { covariateNesting, modelSpecification, type ModelSpecification } from "../index.ts";

const BASE: ModelSpecification = modelSpecification.parse({
  format: 1,
  label: "base",
  structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
  parameters: {
    CL: { initial: { value: 5, unit: "L/h" }, variability: { cv: 30 } },
    VC: { initial: { value: 50, unit: "L" }, variability: { cv: 25 } },
    KA: { initial: { value: 1, unit: "1/h" } },
  },
  residualError: { type: "proportional", proportional: 0.1 },
});

function withEffects(
  spec: ModelSpecification,
  covariates: ModelSpecification["covariates"],
): ModelSpecification {
  return { ...spec, covariates };
}

const WT_ON_CL = { parameter: "CL", column: "WT", form: "power", reference: 70 } as const;
const SEX_ON_VC = { parameter: "VC", column: "SEX", form: "categorical", reference: 0 } as const;

const fitted = (specification: ModelSpecification, estimatedParameters: number) => ({
  specification,
  estimatedParameters,
});

describe("nesting by covariate effects", () => {
  test("a Model plus one covariate effect nests it with one degree of freedom, in either order", () => {
    const full = withEffects(BASE, [WT_ON_CL]);
    expect(covariateNesting(fitted(BASE, 6), fitted(full, 7))).toEqual({
      reduced: "first",
      added: [WT_ON_CL],
      degreesOfFreedom: 1,
    });
    expect(covariateNesting(fitted(full, 7), fitted(BASE, 6))).toMatchObject({
      reduced: "second",
      degreesOfFreedom: 1,
    });
  });

  test("ignores labels and initial values that are estimated", () => {
    const other = modelSpecification.parse({
      ...BASE,
      label: "another name",
      parameters: { CL: { variability: {} }, VC: { variability: {} }, KA: {} },
      residualError: { type: "proportional" },
      covariates: [{ ...WT_ON_CL, initial: 0.75 }],
    });
    expect(covariateNesting(fitted(BASE, 6), fitted(other, 7))?.degreesOfFreedom).toBe(1);
  });

  test("a categorical effect adds a degree of freedom per category besides the reference", () => {
    const full = withEffects(BASE, [WT_ON_CL, SEX_ON_VC]);
    expect(
      covariateNesting(fitted(withEffects(BASE, [WT_ON_CL]), 7), fitted(full, 9)),
    ).toMatchObject({ added: [SEX_ON_VC], degreesOfFreedom: 2 });
  });

  test.each([
    ["the same Model", BASE, BASE, 6, 6],
    [
      "a different structure",
      BASE,
      modelSpecification.parse({
        ...BASE,
        structure: { ...BASE.structure, lag: true },
        parameters: { ...BASE.parameters, TLAG: {} },
      }),
      6,
      7,
    ],
    [
      "different variability",
      BASE,
      { ...BASE, parameters: { ...BASE.parameters, KA: { variability: {} } } },
      6,
      7,
    ],
    [
      "a different residual error model",
      BASE,
      { ...BASE, residualError: { type: "combined" as const } },
      6,
      7,
    ],
    [
      "effects on both sides",
      withEffects(BASE, [WT_ON_CL]),
      withEffects(BASE, [{ ...WT_ON_CL, column: "AGE" }]),
      7,
      7,
    ],
    [
      "the same effect in another form",
      withEffects(BASE, [WT_ON_CL]),
      withEffects(BASE, [{ ...WT_ON_CL, form: "linear" as const }, SEX_ON_VC]),
      7,
      9,
    ],
    [
      "an added effect that is fixed",
      BASE,
      withEffects(BASE, [{ ...WT_ON_CL, initial: 0.75, fixed: true }]),
      6,
      6,
    ],
    [
      "a count of estimated parameters that the effects do not explain",
      BASE,
      withEffects(BASE, [WT_ON_CL]),
      6,
      8,
    ],
  ])("is not found for %s", (_case, first, second, firstCount, secondCount) => {
    expect(covariateNesting(fitted(first, firstCount), fitted(second, secondCount))).toBeNull();
  });

  test("a parameter fixed at another value is a different Model", () => {
    const fixedKa = (value: number): ModelSpecification => ({
      ...BASE,
      parameters: { ...BASE.parameters, KA: { initial: { value, unit: "1/h" }, fixed: true } },
    });
    expect(
      covariateNesting(fitted(fixedKa(1), 5), fitted(withEffects(fixedKa(2), [WT_ON_CL]), 6)),
    ).toBeNull();
    expect(
      covariateNesting(fitted(fixedKa(1), 5), fitted(withEffects(fixedKa(1), [WT_ON_CL]), 6)),
    ).toMatchObject({ degreesOfFreedom: 1 });
  });
});
