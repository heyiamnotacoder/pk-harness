/**
 * Nesting by covariate effects: one Specification equals the other plus
 * covariate effects, so a likelihood-ratio test compares them (D14; stepwise
 * covariate search, M6, needs the same). Other nestings (fewer compartments,
 * variability, residual error) are not recognised: such Models are "not known
 * to be nested" rather than guessed to be.
 */
import { MODEL_PARAMETERS, type ModelSpecification } from "./specification.ts";

type CovariateEffect = NonNullable<ModelSpecification["covariates"]>[number];

/** A fitted Model as nesting needs it: its Specification as fitted, and how many parameters were estimated. */
export interface NestingModel {
  readonly specification: ModelSpecification;
  readonly estimatedParameters: number;
}

export interface CovariateNesting {
  /** Which of the two Models is the reduced one. */
  readonly reduced: "first" | "second";
  /** The covariate effects the full Model adds. */
  readonly added: readonly CovariateEffect[];
  /** The number of parameters the added effects estimate. */
  readonly degreesOfFreedom: number;
}

/**
 * Everything of a Specification that defines the Model, except its covariate
 * effects: not its label, nor initial values that are estimated rather than
 * fixed.
 */
function modelWithoutCovariates(spec: ModelSpecification): string {
  const parameters = MODEL_PARAMETERS.flatMap((name) => {
    const parameter = spec.parameters[name];
    if (parameter === undefined) return [];
    const fixed = parameter.fixed === true;
    return [[name, fixed ? parameter.initial : null, parameter.variability !== undefined]];
  });
  const correlations = (spec.correlations ?? [])
    .map((pair) =>
      [...pair].sort((a, b) => MODEL_PARAMETERS.indexOf(a) - MODEL_PARAMETERS.indexOf(b)),
    )
    .map((pair) => pair.join("/"))
    .sort();
  const { compartments, absorption, lag, elimination } = spec.structure;
  return JSON.stringify([
    [compartments, absorption ?? null, lag === true, elimination],
    parameters,
    correlations,
    spec.residualError.type,
  ]);
}

/** What makes a covariate effect the same effect: not an estimated initial value. */
function effectKey(effect: CovariateEffect): string {
  const fixed = effect.fixed === true;
  return JSON.stringify([
    effect.parameter,
    effect.column,
    effect.form,
    effect.reference ?? "median",
    fixed ? (effect.initial ?? null) : null,
  ]);
}

/** The effects of `full` that `reduced` lacks, if `reduced`'s effects are all in `full`. */
function addedEffects(
  reduced: ModelSpecification,
  full: ModelSpecification,
): CovariateEffect[] | null {
  const inFull = new Map((full.covariates ?? []).map((effect) => [effectKey(effect), effect]));
  const inReduced = new Set((reduced.covariates ?? []).map(effectKey));
  if ([...inReduced].some((key) => !inFull.has(key))) return null;
  return [...inFull].filter(([key]) => !inReduced.has(key)).map(([, effect]) => effect);
}

/**
 * Whether one Model equals the other plus covariate effects, each of them
 * estimated, and with how many degrees of freedom: the difference in
 * estimated parameters, which must be one per continuous effect and at least
 * one per categorical effect (one per category besides the reference). Null
 * when the Models are not known to be nested this way.
 */
export function covariateNesting(
  first: NestingModel,
  second: NestingModel,
): CovariateNesting | null {
  if (
    modelWithoutCovariates(first.specification) !== modelWithoutCovariates(second.specification)
  ) {
    return null;
  }
  const [reduced, full, which] =
    (first.specification.covariates ?? []).length <= (second.specification.covariates ?? []).length
      ? ([first, second, "first"] as const)
      : ([second, first, "second"] as const);
  const added = addedEffects(reduced.specification, full.specification);
  if (added === null || added.length === 0 || added.some((effect) => effect.fixed === true)) {
    return null;
  }
  const degreesOfFreedom = full.estimatedParameters - reduced.estimatedParameters;
  const categorical = added.filter((effect) => effect.form === "categorical").length;
  const continuous = added.length - categorical;
  const explained =
    categorical === 0
      ? degreesOfFreedom === continuous
      : degreesOfFreedom >= continuous + categorical;
  return explained ? { reduced: which, added, degreesOfFreedom } : null;
}
