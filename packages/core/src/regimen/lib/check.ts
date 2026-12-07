/**
 * Checking a simulation request against the fitted Model it simulates, before
 * R simulates anything: what can be told from names, units and counts. Times
 * (a window inside the simulated duration, an infusion shorter than its
 * interval) need unit conversion, so R checks those before it simulates.
 */
import { parseUnit, substanceOf, UnitError, type WrittenDimension } from "../../units/index.ts";
import { parseAucUnit } from "./quantity.ts";
import {
  SIMULATION_LIMITS,
  type ExposureTarget,
  type ParameterUncertainty,
  type Regimen,
  type SimulatedPopulation,
} from "./schema.ts";

/** What a simulation is checked against: the fitted Model, as plain data. */
export interface SimulationModel {
  /** True when doses enter the central compartment (no absorption); null when only R can tell (a Custom Model). */
  readonly intravenous: boolean | null;
  /** The units the Model was fitted in: time, concentration and the dose basis. */
  readonly units: {
    readonly time: string;
    readonly concentration: string;
    readonly amount: string;
  };
  /** The Dataset covariate columns the Model uses, with their units (null for coded columns). */
  readonly covariates: readonly { readonly column: string; readonly unit: string | null }[];
  /** Whether the fit kept the covariance matrix of its estimates. */
  readonly covarianceKept: boolean;
}

/** What is simulated: the Regimens, targets, population and uncertainty. */
export interface SimulationRequest {
  readonly regimens: readonly Regimen[];
  readonly targets: readonly ExposureTarget[];
  readonly population: SimulatedPopulation;
  readonly uncertainty?: ParameterUncertainty | undefined;
}

const SUBSTANCE = { mass: "a mass", amount: "a molar" } as const;

function duplicates(names: readonly string[]): string[] {
  return [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
}

function nameProblems(request: SimulationRequest): string[] {
  return [
    ...duplicates(request.regimens.map((r) => r.name)).map(
      (name) => `Two Regimens are named ${name}: give each its own name.`,
    ),
    ...duplicates(request.targets.map((t) => t.name)).map(
      (name) => `Two targets are named ${name}: give each its own name.`,
    ),
  ];
}

function substanceOfUnit(text: string): "mass" | "amount" | null {
  return substanceOf(parseUnit(text, { expect: ["mass", "amount", "concentration"] }));
}

/** Concentration units a target compares with, as written. */
function targetConcentrations(target: ExposureTarget): string[] {
  switch (target.metric) {
    case "auc":
      return [target.minimum, target.maximum].flatMap((q) =>
        q === undefined ? [] : [parseAucUnit(q.unit).concentration.symbol],
      );
    case "cmax":
    case "cmin":
      return [target.minimum, target.maximum].flatMap((q) => (q === undefined ? [] : [q.unit]));
    case "time-above":
      return [target.concentration.unit];
    default:
      return target.mics.map((mic) => mic.unit);
  }
}

function regimenProblems(request: SimulationRequest, model: SimulationModel): string[] {
  const doseSubstance = substanceOfUnit(model.units.amount);
  return request.regimens.flatMap((r) => {
    const problems: string[] = [];
    if (r.infusionDuration !== undefined && model.intravenous === false) {
      problems.push(
        `Regimen ${r.name} gives infusions, but the Model absorbs its doses: leave infusionDuration out.`,
      );
    }
    for (const dose of [r.dose, r.loadingDose]) {
      if (dose === undefined || doseSubstance === null) continue;
      const substance = substanceOfUnit(dose.unit);
      if (substance !== doseSubstance) {
        problems.push(
          `Regimen ${r.name} gives doses in ${dose.unit}, but the Model's doses are in ${model.units.amount}: give ${SUBSTANCE[doseSubstance]} unit, since converting needs a molecular weight.`,
        );
        break;
      }
    }
    return problems;
  });
}

function targetProblems(request: SimulationRequest, model: SimulationModel): string[] {
  const substance = substanceOfUnit(model.units.concentration);
  if (substance === null) return [];
  return request.targets.flatMap((target) => {
    const wrong = targetConcentrations(target).find((unit) => substanceOfUnit(unit) !== substance);
    return wrong === undefined
      ? []
      : [
          `Target ${target.name} uses ${wrong}, but the Model's concentrations are in ${model.units.concentration}: give ${SUBSTANCE[substance]} concentration, since converting needs a molecular weight.`,
        ];
  });
}

function statedProblems(
  stated: Readonly<Record<string, number | { value: number; unit: string }>>,
  model: SimulationModel,
): string[] {
  const used = model.covariates.map((c) => c.column);
  const problems = used
    .filter((column) => !(column in stated))
    .map(
      (column) =>
        `The Model uses ${column}: give its value, or "dataset" to resample the Dataset's subjects. A covariate is never guessed.`,
    );
  for (const [column, value] of Object.entries(stated)) {
    const covariate = model.covariates.find((c) => c.column === column);
    if (covariate === undefined) {
      problems.push(
        `The Model does not use ${column}; it uses ${used.join(", ")}. Leave ${column} out.`,
      );
      continue;
    }
    if (covariate.unit === null) {
      if (typeof value !== "number") {
        problems.push(`${column} is a coded column with no unit: give its code as a number.`);
      }
      continue;
    }
    if (typeof value === "number") {
      problems.push(`${column} is in ${covariate.unit}: give its value with a unit.`);
      continue;
    }
    // A Dataset column's unit has a base dimension, which a unit can be written in.
    const expected = parseUnit(covariate.unit).dimension as WrittenDimension;
    try {
      parseUnit(value.unit, { expect: [expected] });
    } catch (error) {
      if (!(error instanceof UnitError)) throw error;
      problems.push(`${column}: ${error.message}`);
    }
  }
  return problems;
}

function populationProblems(population: SimulatedPopulation, model: SimulationModel): string[] {
  const { covariates } = population;
  if (model.covariates.length === 0) {
    return covariates === undefined
      ? []
      : ["The Model uses no covariates: leave population.covariates out."];
  }
  if (covariates === undefined) {
    const used = model.covariates.map((c) => c.column).join(", ");
    return [
      `The Model uses ${used}: set population.covariates to "dataset" to resample the Dataset's subjects, or give a value for each.`,
    ];
  }
  return covariates === "dataset" ? [] : statedProblems(covariates, model);
}

function sizeProblems(request: SimulationRequest, model: SimulationModel): string[] {
  const problems: string[] = [];
  if (request.uncertainty !== undefined && !model.covarianceKept) {
    problems.push(
      "The fit's covariance step failed, so it kept no covariance matrix to draw parameter uncertainty from: leave uncertainty out, or fit the Model again.",
    );
  }
  const replicates = request.uncertainty?.replicates ?? 1;
  const total = request.regimens.length * request.population.subjects * replicates;
  if (total > SIMULATION_LIMITS.subjectSimulations) {
    problems.push(
      `That is ${String(total)} subject-simulations (Regimens × subjects × replicates); at most ${String(SIMULATION_LIMITS.subjectSimulations)} are allowed in one call. Simulate fewer subjects, replicates or Regimens.`,
    );
  }
  return problems;
}

/** Why the request cannot be simulated with this Model; empty when it can. */
export function simulationProblems(request: SimulationRequest, model: SimulationModel): string[] {
  return [
    ...nameProblems(request),
    ...regimenProblems(request, model),
    ...targetProblems(request, model),
    ...populationProblems(request.population, model),
    ...sizeProblems(request, model),
  ];
}
