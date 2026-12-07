// A fit compared with its references: each quantity is read from the
// fit-model output on the scale its reference was published on and judged by
// the reference's tolerance. Converting between published scales (a CV% to a
// variance, an SD to a variance, θ to exp(θ) − 1) and measuring differences
// is benchmark bookkeeping, as the response-time benchmark's medians are; the
// estimates themselves come from R.
import type { Quantity, Reference, Tolerance, ValidationCase, ValidationCases } from "./cases.ts";

/**
 * What the comparison reads from a fit-model Run's output. FitModelOutput
 * has this shape; only these fields are needed.
 */
export interface FitResults {
  readonly parameters: readonly {
    readonly name: string;
    readonly estimate: number | null;
    readonly unit: string;
    /** SE of log(estimate). */
    readonly se: number | null;
    readonly variability: { readonly cv: number | null } | null;
  }[];
  readonly covariateEffects: readonly {
    readonly parameter: string;
    readonly column: string;
    readonly level: number | null;
    readonly estimate: number | null;
    readonly se: number | null;
  }[];
  readonly residualError: {
    readonly additive?:
      { readonly estimate: number; readonly unit: string; readonly rse: number | null } | undefined;
    readonly proportional?: { readonly estimate: number; readonly rse: number | null } | undefined;
  };
  readonly fittedModel: {
    readonly objectiveFunction: number | null;
    readonly aic: number | null;
    readonly estimatedParameters: number;
  };
}

/** What a difference is measured in, one per kind of tolerance. */
export const MEASURES = [
  "relative",
  "absolute",
  "reference standard errors",
  "estimate standard errors",
] as const;
export type Measure = (typeof MEASURES)[number];

/** One reference value against the fit. */
export interface Comparison {
  /** The quantity in words, such as "CL (L/h)" or "ω² of CL". */
  readonly quantity: string;
  readonly reference: number;
  /** The reference's published standard error, if it has one. */
  readonly referenceSe: number | null;
  readonly source: string;
  /** The fit's value on the reference's scale; null when the fit does not give it. */
  readonly actual: number | null;
  /** The tolerance's name in the case file. */
  readonly tolerance: string;
  readonly measure: Measure;
  /** |actual − reference| in the tolerance's measure; null without a value. */
  readonly difference: number | null;
  readonly allowed: number;
  readonly within: boolean;
  /** Why there is no value, when there is none. */
  readonly note: string | null;
}

/** Each reference of the case against the fit's output, in the case's order. */
export function compareFit(
  validationCase: ValidationCase,
  tolerances: ValidationCases["tolerances"],
  fit: FitResults,
): Comparison[] {
  return validationCase.references.map((reference) => {
    const tolerance = tolerances[reference.tolerance];
    if (tolerance === undefined) {
      throw new Error(`${validationCase.id}: unknown tolerance "${reference.tolerance}".`);
    }
    return compareOne(reference, tolerance, fit);
  });
}

/** A quantity's value, and its estimate's standard error on the scale differences are measured on. */
type Read =
  | { readonly value: number; readonly estimateSe: EstimateSe | null }
  | { readonly value: null; readonly note: string };

/** The estimate's SE, and the transform differences are measured through (log for typical values). */
interface EstimateSe {
  readonly se: number;
  readonly scale: "natural" | "log";
}

function compareOne(reference: Reference, tolerance: Tolerance, fit: FitResults): Comparison {
  const read = readQuantity(reference.quantity, fit);
  const [measure, allowed] = measureOf(tolerance);
  const base = {
    quantity: quantityLabel(reference.quantity),
    reference: reference.value,
    referenceSe: reference.se ?? null,
    source: reference.source,
    tolerance: reference.tolerance,
    measure,
    allowed,
  };
  if (read.value === null) {
    return { ...base, actual: null, difference: null, within: false, note: read.note };
  }
  const difference = differenceOf(measure, read, reference);
  if (difference === null) {
    return {
      ...base,
      actual: read.value,
      difference: null,
      within: false,
      note: "The fit gives no standard error for this value.",
    };
  }
  return { ...base, actual: read.value, difference, within: difference <= allowed, note: null };
}

function measureOf(tolerance: Tolerance): [Measure, number] {
  if ("relative" in tolerance) return ["relative", tolerance.relative];
  if ("absolute" in tolerance) return ["absolute", tolerance.absolute];
  if ("standardErrors" in tolerance) return ["reference standard errors", tolerance.standardErrors];
  return ["estimate standard errors", tolerance.estimateStandardErrors];
}

function differenceOf(
  measure: Measure,
  read: { readonly value: number; readonly estimateSe: EstimateSe | null },
  reference: Reference,
): number | null {
  const gap = Math.abs(read.value - reference.value);
  switch (measure) {
    case "relative":
      return gap / Math.abs(reference.value);
    case "absolute":
      return gap;
    case "reference standard errors":
      return reference.se === undefined ? null : gap / reference.se;
    case "estimate standard errors": {
      const own = read.estimateSe;
      if (own === null || own.se <= 0) return null;
      return own.scale === "log"
        ? Math.abs(Math.log(read.value) - Math.log(reference.value)) / own.se
        : gap / own.se;
    }
  }
}

function readQuantity(q: Quantity, fit: FitResults): Read {
  switch (q.kind) {
    case "typical": {
      const p = fit.parameters.find((x) => x.name === q.parameter);
      if (p?.estimate == null)
        return { value: null, note: `The fit has no typical value of ${q.parameter}.` };
      if (p.unit !== q.unit)
        return { value: null, note: `The fit gives ${q.parameter} in ${p.unit}, not ${q.unit}.` };
      return { value: p.estimate, estimateSe: p.se === null ? null : { se: p.se, scale: "log" } };
    }
    case "variance": {
      const cv = fit.parameters.find((x) => x.name === q.parameter)?.variability?.cv;
      if (cv == null)
        return { value: null, note: `The fit estimated no variability on ${q.parameter}.` };
      // CV% of a log-normal parameter: 100 √(exp(ω²) − 1).
      return { value: Math.log(1 + (cv / 100) ** 2), estimateSe: null };
    }
    case "covariate": {
      const effect = fit.covariateEffects.find(
        (e) =>
          e.parameter === q.parameter && e.column === q.column && e.level === (q.level ?? null),
      );
      if (effect?.estimate == null) {
        return { value: null, note: `The fit has no effect of ${q.column} on ${q.parameter}.` };
      }
      if (q.as === "fractional-change")
        return { value: Math.exp(effect.estimate) - 1, estimateSe: null };
      return {
        value: effect.estimate,
        estimateSe: effect.se === null ? null : { se: effect.se, scale: "natural" },
      };
    }
    case "residual": {
      const part = fit.residualError[q.part];
      if (part === undefined)
        return { value: null, note: `The fit has no ${q.part} residual error.` };
      const unit = fit.residualError.additive?.unit;
      if (q.part === "additive" && q.unit !== undefined && unit !== q.unit) {
        return {
          value: null,
          note: `The fit gives the additive error in ${String(unit)}, not ${q.unit}.`,
        };
      }
      if (q.as === "variance") return { value: part.estimate ** 2, estimateSe: null };
      const se = part.rse === null ? null : (part.estimate * part.rse) / 100;
      return { value: part.estimate, estimateSe: se === null ? null : { se, scale: "natural" } };
    }
    case "objective": {
      const { objectiveFunction, aic, estimatedParameters } = fit.fittedModel;
      const value =
        q.as === "ofv" ? objectiveFunction : aic === null ? null : aic - 2 * estimatedParameters;
      if (value === null) return { value: null, note: "The fit gives no objective function." };
      return { value, estimateSe: null };
    }
  }
}

/** The quantity in words, for results and the summary. */
export function quantityLabel(q: Quantity): string {
  switch (q.kind) {
    case "typical":
      return `${q.parameter} (${q.unit})`;
    case "variance":
      return `ω² of ${q.parameter}`;
    case "covariate": {
      const covariate = q.level === undefined ? q.column : `${q.column} = ${String(q.level)}`;
      return `${covariate} on ${q.parameter}${q.as === "fractional-change" ? ", as a fractional change" : ""}`;
    }
    case "residual":
      return `${q.part} error ${q.as === "sd" ? "SD" : "variance"}${q.unit === undefined ? "" : ` (${q.unit})`}`;
    case "objective":
      return q.as === "ofv" ? "objective function" : "−2 log-likelihood";
  }
}
