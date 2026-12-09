/**
 * Published Models in words, for the Agent, the CLI and reports. The numbers
 * in them are the library's own, as written.
 */
import { describeQuantity, describeRegimen } from "../../regimen/index.ts";
import { describeDerivation } from "./formulas.ts";
import type { PatientInputs } from "./patient.ts";
import type { CovariateDefinition, PublishedModelFile, Reproduction } from "./schema.ts";

/** "WT: weight in kg", "CLCR: Cockcroft-Gault with total body weight, in L/h". */
export function describeCovariate(name: string, definition: CovariateDefinition): string {
  if ("derived" in definition)
    return `${name}: ${describeDerivation(definition.derived)}, in ${definition.unit}`;
  if (definition.unit !== undefined) return `${name}: ${definition.input} in ${definition.unit}`;
  const values = Object.entries(definition.values ?? {})
    .map(([value, number]) => `${value} ${String(number)}`)
    .join(", ");
  return `${name}: ${definition.input} (${values})`;
}

type Range = PublishedModelFile["population"]["ranges"][number];

/** "age 19.7 to 83.3 y (mean ± 2 SD; reported 51.5 ± 15.9 years, Table 1)". */
export function describeRange(range: Range): string {
  const unit = range.unit === undefined ? "" : ` ${range.unit}`;
  const bounds =
    range.minimum !== undefined && range.maximum !== undefined
      ? `${String(range.minimum)} to ${String(range.maximum)}${unit}`
      : range.minimum !== undefined
        ? `at least ${String(range.minimum)}${unit}`
        : `at most ${String(range.maximum)}${unit}`;
  return `${range.of} ${bounds} (${range.basis}; reported ${range.reported}, ${range.location})`;
}

const METRICS = { auc24: "AUC over 24 hours", cmax: "peak", cmin: "trough" } as const;

/** "typical cl for CLCR 5.4, WT 65", "AUC over 24 hours at steady state on 975 mg every 8 h ...". */
export function describeReproduction(check: Reproduction): string {
  const patient: Readonly<Record<string, number | PatientInputs[string]>> =
    check.at.covariates ?? check.at.inputs ?? {};
  const at = Object.entries(patient)
    .map(([name, value]) =>
      typeof value === "object" ? `${name} ${describeQuantity(value)}` : `${name} ${String(value)}`,
    )
    .join(", ");
  switch (check.kind) {
    case "covariate":
      return `${check.name} for ${at}`;
    case "parameter":
      return `typical ${check.name} for ${at}`;
    case "exposure":
      return `${METRICS[check.metric]} at steady state on ${describeRegimen(check.regimen)}, for ${at}`;
  }
}
