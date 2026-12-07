/**
 * Published Models in words, for the Agent, the CLI and reports. The numbers
 * in them are the library's own, as written.
 */
import { describeDerivation } from "./formulas.ts";
import type { CovariateDefinition, PublishedModelFile } from "./schema.ts";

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
