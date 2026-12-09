// Scoring one repetition against its task: which expected calls the Agent
// made, in order, whether the Tools' Runs hold the expected results, and
// whether the Final Model is the expert's.
import type { ModelAspectCheck, ModelCheck, ResultCheck } from "../../results/index.ts";
import {
  valueAt,
  type ExpectedCall,
  type ExpectedModel,
  type ExpectedResult,
} from "../../tasks/index.ts";
import type { FinalModel, FittedSpecification } from "./final-model.ts";

/**
 * The required expected calls the Agent did not make, matching by name, or
 * by one of the call's alternatives, in order; other calls may come between.
 */
export function missingCalls(
  expected: readonly ExpectedCall[],
  made: readonly { readonly name: string }[],
): string[] {
  const missing: string[] = [];
  let next = 0;
  for (const { name, alternatives } of expected.filter((call) => call.required)) {
    const found = made.findIndex(
      (call, index) => index >= next && (call.name === name || alternatives.includes(call.name)),
    );
    if (found === -1) missing.push(name);
    else next = found + 1;
  }
  return missing;
}

/**
 * Each expected result checked against the output of the last succeeded Run
 * of its Tool (`outputs`, by Tool name). A number passes within its relative
 * tolerance (absolute when the expected value is 0); text must be equal.
 */
export function checkResults(
  expected: readonly ExpectedResult[],
  outputs: ReadonlyMap<string, unknown>,
): ResultCheck[] {
  return expected.map((result) => {
    const value = outputs.has(result.tool)
      ? valueAt(outputs.get(result.tool), result.path)
      : undefined;
    const actual =
      typeof value === "number" || typeof value === "string" || typeof value === "boolean"
        ? value
        : null;
    return {
      name: result.name,
      tool: result.tool,
      path: result.path,
      expected: result.value,
      relativeTolerance: result.relativeTolerance,
      actual,
      passed: matches(actual, result.value, result.relativeTolerance),
    };
  });
}

/**
 * The Final Model (`null` when no Model was chosen) against the expert's:
 * structure, between-subject variability, covariate effects and residual
 * error must be the same, each expected typical value within its tolerance in
 * the same unit, and each expected covariate effect's θ within its tolerance.
 */
export function checkModel(expected: ExpectedModel, final: FinalModel | null): ModelCheck {
  const spec = final?.specification;
  const custom = final !== null && spec === null ? "Custom Model" : null;
  const inWords = (
    name: string,
    want: string,
    of: (spec: NonNullable<FittedSpecification>) => string,
  ): ModelAspectCheck => {
    const actual = spec == null ? custom : of(spec);
    return { name, expected: want, actual, relativeTolerance: null, passed: actual === want };
  };
  const numeric = (
    name: string,
    want: number,
    actual: number | string | null,
    relativeTolerance: number,
  ): ModelAspectCheck => ({
    name,
    expected: want,
    actual,
    relativeTolerance,
    passed: matches(actual, want, relativeTolerance),
  });
  const aspects = [
    inWords("Structure", describeStructure(expected.structure), (s) =>
      describeStructure(s.structure),
    ),
    inWords("Between-subject variability", listed(expected.variability), (s) =>
      listed(
        Object.entries(s.parameters).flatMap(([name, p]) =>
          p.variability === undefined ? [] : [name],
        ),
      ),
    ),
    inWords("Covariate effects", listed(expected.covariates.map(describeCovariate)), (s) =>
      listed((s.covariates ?? []).map(describeCovariate)),
    ),
    inWords("Residual error", expected.residualError, (s) => s.residualError.type),
    ...expected.estimates.map(({ parameter, value, unit, relativeTolerance }) => {
      const found = final?.estimates.find((e) => e.parameter === parameter);
      // R converts units, the benchmark does not: a value in another unit is shown with it and does not match.
      const actual =
        found?.estimate == null
          ? null
          : found.unit === unit
            ? found.estimate
            : `${String(found.estimate)} ${found.unit}`;
      return numeric(`${parameter} (${unit})`, value, actual, relativeTolerance);
    }),
    ...expected.covariates.flatMap((effect) => {
      if (effect.estimate === undefined) return [];
      const found = final?.covariateEffects.find(
        (e) =>
          e.parameter === effect.parameter && e.column === effect.column && e.form === effect.form,
      );
      const { value, relativeTolerance } = effect.estimate;
      return [
        numeric(
          `θ of ${describeCovariate(effect)}`,
          value,
          found?.estimate ?? null,
          relativeTolerance,
        ),
      ];
    }),
  ];
  return {
    reference: final?.reference ?? null,
    aspects,
    passed: aspects.every((aspect) => aspect.passed),
  };
}

/** A task's Final Model score; `null` for a task with no expected Model. */
export function scoreModel(
  expected: ExpectedModel | undefined,
  final: FinalModel | null,
): ModelCheck | null {
  return expected === undefined ? null : checkModel(expected, final);
}

type Structure = ExpectedModel["structure"] | NonNullable<FittedSpecification>["structure"];

type Covariate =
  | ExpectedModel["covariates"][number]
  | NonNullable<NonNullable<FittedSpecification>["covariates"]>[number];

/** "2 compartments, first-order absorption with lag, linear elimination". */
function describeStructure({ compartments, absorption, lag, elimination }: Structure): string {
  return [
    `${String(compartments)} ${compartments === 1 ? "compartment" : "compartments"}`,
    absorption === undefined
      ? "no absorption"
      : `${absorption} absorption${lag === true ? " with lag" : ""}`,
    `${elimination} elimination`,
  ].join(", ");
}

/** "WT on CL (power)". */
function describeCovariate({ parameter, column, form }: Covariate): string {
  return `${column} on ${parameter} (${form})`;
}

/** Sorted, so that the order they were written in does not matter; "none" when empty. */
function listed(items: readonly string[]): string {
  return items.length === 0 ? "none" : [...items].sort().join(", ");
}

function matches(
  actual: ResultCheck["actual"],
  expected: number | string,
  tolerance: number,
): boolean {
  if (typeof expected === "string") return actual === expected;
  if (typeof actual !== "number") return false;
  const scale = expected === 0 ? 1 : Math.abs(expected);
  return Math.abs(actual - expected) <= tolerance * scale;
}
