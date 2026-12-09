/**
 * A Published Model and a patient's inputs as R takes them (r/R/published.R,
 * r/R/individualize.R): the Model text, its units and its covariates'
 * definitions, and the inputs with their documented defaults, every unit in
 * its canonical symbol. Shared by the Tools that run Published Models.
 */
import {
  withDefaults,
  type CovariateDefinition,
  type PatientInputs,
  type PublishedModel,
} from "../../published/index.ts";
import type { Quantity } from "../../regimen/index.ts";
import { parseUnit } from "../../units/index.ts";

/** A quantity with its unit as R takes it: a canonical symbol. */
export const canonical = (q: Quantity): Quantity => ({
  value: q.value,
  unit: parseUnit(q.unit).symbol,
});

/** A covariate definition with its units, and its formula's, in canonical symbols. */
function engineCovariate(definition: CovariateDefinition): unknown {
  if (!("derived" in definition)) {
    return definition.unit === undefined
      ? definition
      : { ...definition, unit: parseUnit(definition.unit).symbol };
  }
  const derived = definition.derived;
  return {
    unit: parseUnit(definition.unit).symbol,
    derived:
      derived.formula !== "cockcroft-gault"
        ? derived
        : {
            ...derived,
            ...(derived.creatinineFloor === undefined
              ? {}
              : { creatinineFloor: canonical(derived.creatinineFloor) }),
            ...(derived.maximum === undefined ? {} : { maximum: canonical(derived.maximum) }),
          },
  };
}

/** The Model text, its units and its covariates' definitions. */
export function engineModel(model: PublishedModel) {
  return {
    code: model.code,
    units: {
      time: parseUnit(model.units.time).symbol,
      concentration: parseUnit(model.units.concentration).symbol,
      amount: parseUnit(model.units.amount).symbol,
    },
    covariates: Object.fromEntries(
      Object.entries(model.covariates).map(([name, d]) => [name, engineCovariate(d)]),
    ),
  };
}

/** A patient's inputs with the Model's documented defaults filled in. */
export function engineInputs(model: PublishedModel, inputs: PatientInputs) {
  return Object.fromEntries(
    Object.entries(withDefaults(model, inputs)).map(([name, value]) => [
      name,
      typeof value === "object" ? canonical(value) : value,
    ]),
  );
}
