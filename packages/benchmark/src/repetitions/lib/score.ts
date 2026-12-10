// Scoring one repetition against its task: which expected calls the Agent
// made, in order, whether the Tools' Runs hold the expected results, and
// whether the Final Model is the expert's.
import type { ModelAspectCheck, ModelCheck, ResultCheck } from "../../results/index.ts";
import {
  MEAN_ABSORPTION_TIME,
  valueAt,
  type ExpectedCall,
  type ExpectedModel,
  type ExpectedResult,
} from "../../tasks/index.ts";
import type { FinalEstimate, FinalModel, FittedSpecification } from "./final-model.ts";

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
 * A task may accept variations of the expert's Model (an absorption lag, with
 * or without between-subject variability on it, and other residual errors)
 * in its place when they fit the Dataset at least as well: a Final Model that
 * uses one passes only with an AIC comparable with the expert's Model's and
 * no more than the margin above it.
 */
export function checkModel(expected: ExpectedModel, final: FinalModel | null): ModelCheck {
  const spec = final?.specification;
  const custom = final !== null && spec === null ? "Custom Model" : null;
  const { accepted } = expected;
  const lag = accepted?.lag === true;
  const inWords = (
    name: string,
    want: string,
    of: (spec: NonNullable<FittedSpecification>) => string,
    variations: AcceptedWords = { values: [], inWords: "" },
  ): WordsCheck => {
    const actual = spec == null ? custom : of(spec);
    const variation = actual !== null && variations.values.includes(actual);
    return {
      variation,
      check: {
        name,
        expected: variations.values.length === 0 ? want : `${want} (or ${variations.inWords})`,
        actual,
        relativeTolerance: null,
        passed: actual === want || variation,
      },
    };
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
  const residualErrors = accepted?.residualErrors ?? [];
  const inWordsChecks = [
    inWords(
      "Structure",
      describeStructure(expected.structure),
      (s) => describeStructure(s.structure),
      lag
        ? { values: [describeStructure({ ...expected.structure, lag: true })], inWords: "with lag" }
        : undefined,
    ),
    inWords(
      "Between-subject variability",
      listed(expected.variability),
      (s) =>
        listed(
          Object.entries(s.parameters).flatMap(([name, p]) =>
            p.variability === undefined ? [] : [name],
          ),
        ),
      lag
        ? { values: [listed([...expected.variability, LAG])], inWords: `with ${LAG}` }
        : undefined,
    ),
    inWords("Covariate effects", listed(expected.covariates.map(describeCovariate)), (s) =>
      listed((s.covariates ?? []).map(describeCovariate)),
    ),
    inWords("Residual error", expected.residualError, (s) => s.residualError.type, {
      values: residualErrors,
      inWords: residualErrors.join(", "),
    }),
  ];
  const aspects = [
    ...inWordsChecks.map(({ check }) => check),
    ...expected.estimates.map(({ parameter, value, unit, relativeTolerance }) => {
      const found =
        parameter === MEAN_ABSORPTION_TIME
          ? meanAbsorptionTime(final)
          : final?.estimates.find((e) => e.parameter === parameter);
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
  if (accepted !== undefined) {
    const variation = inWordsChecks.some((words) => words.variation);
    aspects.push(checkAic(accepted, final, variation));
  }
  return {
    reference: final?.reference ?? null,
    aspects,
    passed: aspects.every((aspect) => aspect.passed),
  };
}

/** An aspect in words, and whether its value is one of the task's accepted variations. */
interface WordsCheck {
  readonly check: ModelAspectCheck;
  readonly variation: boolean;
}

/** The values an aspect in words may take besides the expert's, and how its expected words name them. */
interface AcceptedWords {
  readonly values: readonly string[];
  readonly inWords: string;
}

/** The absorption lag's parameter. */
const LAG = "TLAG";

/**
 * The Final Model's AIC against the expert's Model's: needed only when the
 * Final Model uses an accepted variation, and comparable only for a fit like
 * the expert's, by FOCEi to the same observations.
 */
function checkAic(
  { aic, aicMargin, observations }: NonNullable<ExpectedModel["accepted"]>,
  final: FinalModel | null,
  variation: boolean,
): ModelAspectCheck {
  const name = `AIC (a variation's within ${String(aicMargin)} of the expert's Model's)`;
  if (final?.aic == null) {
    // Without a Final Model nothing matches; the expert's own Model needs no AIC.
    return {
      name,
      expected: aic,
      actual: null,
      relativeTolerance: null,
      passed: final !== null && !variation,
    };
  }
  const unlike = [
    ...(final.estimation === COMPARABLE_ESTIMATION ? [] : [final.estimation.toUpperCase()]),
    ...(final.observations === observations ? [] : [`${String(final.observations)} observations`]),
  ];
  const actual = unlike.length === 0 ? final.aic : `${String(final.aic)} (${unlike.join(", ")})`;
  return {
    name,
    expected: aic,
    actual,
    relativeTolerance: null,
    passed: !variation || (typeof actual === "number" && actual <= aic + aicMargin),
  };
}

/** The estimation method of the expert's AIC. */
const COMPARABLE_ESTIMATION: FinalModel["estimation"] = "focei";

/**
 * The Final Model's mean absorption time, TLAG + 1/KA (1/KA without a lag),
 * in the time unit KA is per. Null without KA, or without TLAG in that unit
 * when the Model has a lag.
 */
function meanAbsorptionTime(final: FinalModel | null): FinalEstimate | null {
  const of = (parameter: string) => final?.estimates.find((e) => e.parameter === parameter);
  const ka = of("KA");
  const time = ka?.unit.startsWith("1/") === true ? ka.unit.slice(2) : null;
  if (ka?.estimate == null || time === null) return null;
  if (final?.specification?.structure.lag !== true) {
    return { parameter: MEAN_ABSORPTION_TIME, estimate: 1 / ka.estimate, unit: time };
  }
  const lag = of(LAG);
  if (lag?.estimate == null || lag.unit !== time) return null;
  return { parameter: MEAN_ABSORPTION_TIME, estimate: lag.estimate + 1 / ka.estimate, unit: time };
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
