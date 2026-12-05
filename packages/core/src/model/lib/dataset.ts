/**
 * Checking a Specification against the Dataset it is to be fitted to, before
 * R fits anything. The Dataset is described as plain data, so this module
 * does not depend on `dataset`: the fitting Tool reads the Dataset and passes
 * what matters here.
 */
import { parseUnit, type Unit } from "../../units/index.ts";
import { listNames, type ModelSpecification } from "./specification.ts";

/** What a Specification is checked against: the Dataset's route, units and covariates. */
export interface ModelDataset {
  /** The route recorded at import, or null when the user gave none. */
  readonly route: "extravascular" | "iv-bolus" | "iv-infusion" | null;
  /** Unit symbols of TIME, DV and AMT. */
  readonly units: { readonly time: string; readonly concentration: string; readonly dose: string };
  /** The Dataset's covariate columns, with their units. */
  readonly covariates: readonly { readonly name: string; readonly unit: string | null }[];
}

type Quantity = "mass" | "amount";

/** Whether a dose, dose rate or concentration unit counts mass or moles. */
function quantityOf(unit: Unit): Quantity | null {
  switch (unit.dimension) {
    case "mass":
    case "mass/time":
      return "mass";
    case "amount":
    case "amount/time":
      return "amount";
    case "concentration":
      return quantityOf(parseUnit(unit.symbol.split("/")[0] ?? ""));
    default:
      return null;
  }
}

const KIND = { mass: "a mass", amount: "a molar" } as const;

function routeProblems(spec: ModelSpecification, route: ModelDataset["route"]): string[] {
  if (route === null) {
    return [
      "The Dataset has no recorded route. Import it again, saying how the doses were given (extravascular, iv-bolus or iv-infusion).",
    ];
  }
  const absorbed = spec.structure.absorption !== undefined;
  if (route === "extravascular" && !absorbed) {
    return [
      "The Dataset's doses are extravascular, so the Model needs absorption: first-order or zero-order.",
    ];
  }
  if (route !== "extravascular" && absorbed) {
    return [
      `The Dataset's doses are ${route}, so the Model has no absorption: leave structure.absorption out.`,
    ];
  }
  return [];
}

function covariateProblems(spec: ModelSpecification, dataset: ModelDataset): string[] {
  const names = dataset.covariates.map((c) => c.name);
  const known = names.length === 0 ? "which has none" : `whose covariates are ${listNames(names)}`;
  return (spec.covariates ?? [])
    .filter((effect) => !names.includes(effect.column))
    .map((effect) => `${effect.column} is not a covariate of the Dataset, ${known}.`);
}

function unitProblems(spec: ModelSpecification, dataset: ModelDataset): string[] {
  const dose = quantityOf(parseUnit(dataset.units.dose));
  const concentration = quantityOf(parseUnit(dataset.units.concentration));
  const problems: string[] = [];
  const check = (
    what: string,
    written: string,
    against: Quantity | null,
    of: string,
    example: Record<Quantity, string>,
  ) => {
    const quantity = quantityOf(parseUnit(written));
    if (quantity === null || against === null || quantity === against) return;
    problems.push(
      `${what} is in ${written}, ${KIND[quantity]} unit, but ${of}: give it in ${example[against]}.`,
    );
  };
  const vmax = spec.parameters.VMAX?.initial;
  if (vmax !== undefined) {
    check("VMAX", vmax.unit, dose, `doses are in ${dataset.units.dose}`, {
      mass: "a mass unit per time, such as mg/h",
      amount: "a molar unit per time, such as umol/h",
    });
  }
  const concentrations = {
    mass: "a mass concentration, such as mg/L",
    amount: "a molar concentration, such as umol/L",
  };
  const of = `concentrations are in ${dataset.units.concentration}`;
  const km = spec.parameters.KM?.initial;
  if (km !== undefined) check("KM", km.unit, concentration, of, concentrations);
  const additive = spec.residualError.additive;
  if (additive !== undefined) {
    check("The additive error", additive.unit, concentration, of, concentrations);
  }
  return problems;
}

/**
 * Everything that stops a valid Specification from being fitted to this
 * Dataset, as sentences for people and the Agent; empty when nothing does.
 */
export function checkAgainstDataset(spec: ModelSpecification, dataset: ModelDataset): string[] {
  return [
    ...routeProblems(spec, dataset.route),
    ...covariateProblems(spec, dataset),
    ...unitProblems(spec, dataset),
  ];
}
