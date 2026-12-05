/** A Model in words, for people, reports and the Agent. Holds no number. */
import {
  describeStructure,
  listNames,
  MODEL_PARAMETERS,
  type ModelSpecification,
} from "./specification.ts";

function variability(spec: ModelSpecification): string {
  const names = MODEL_PARAMETERS.filter((name) => spec.parameters[name]?.variability !== undefined);
  if (names.length === 0) return "no between-subject variability";
  const pairs = (spec.correlations ?? []).map(([a, b]) => `${a} with ${b}`);
  const correlated = pairs.length === 0 ? "" : ` (${listNames(pairs)} correlated)`;
  return `between-subject variability on ${listNames(names)}${correlated}`;
}

function covariates(spec: ModelSpecification): string {
  const effects = (spec.covariates ?? []).map(
    (effect) => `${effect.column} on ${effect.parameter} (${effect.form})`,
  );
  return effects.length === 0
    ? "no covariate effects"
    : `covariate effects of ${listNames(effects)}`;
}

/** "Two-compartment Model with …; between-subject variability on …; …; combined residual error." */
export function describeModel(spec: ModelSpecification): string {
  const structure = describeStructure(spec.structure);
  const text = [
    structure.charAt(0).toUpperCase() + structure.slice(1),
    variability(spec),
    covariates(spec),
    `${spec.residualError.type} residual error`,
  ].join("; ");
  return `${text}.`;
}
