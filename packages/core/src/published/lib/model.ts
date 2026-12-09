/**
 * A Published Model as read from the library: its file, checked for what a
 * schema cannot see (covariates against inputs, units, the Model text and the
 * paper's results), the patient inputs it needs, and checking a patient
 * against it (D39).
 */
import { parseAucUnit } from "../../regimen/index.ts";
import {
  parseUnit,
  pkParameterUnits,
  UnitError,
  type WrittenDimension,
} from "../../units/index.ts";
import { FORMULAS } from "./formulas.ts";
import { INPUT_NAMES, INPUTS, isInputName, type InputName } from "./inputs.ts";
import { patientInputs, type PatientInputs } from "./patient.ts";
import type { CovariateDefinition, PublishedModelFile, Reproduction } from "./schema.ts";

export interface PublishedModel extends PublishedModelFile {
  /** The Model text, its lines joined. */
  readonly code: string;
  /** The patient inputs its covariates need, in the vocabulary's order. */
  readonly inputs: readonly InputName[];
}

/** The inputs one covariate needs. */
export function covariateInputs(definition: CovariateDefinition): readonly InputName[] {
  return "input" in definition
    ? [definition.input]
    : FORMULAS[definition.derived.formula].needs(definition.derived);
}

function neededInputs(file: PublishedModelFile): readonly InputName[] {
  const needed = new Set(Object.values(file.covariates).flatMap(covariateInputs));
  return INPUT_NAMES.filter((name) => needed.has(name));
}

/** The message of a UnitError `read` throws, or null when it throws none. */
function unitError(read: () => unknown): string | null {
  try {
    read();
    return null;
  } catch (error) {
    if (error instanceof UnitError) return error.message;
    throw error;
  }
}

function unitProblem(unit: string, dimensions: readonly WrittenDimension[]): string | null {
  return unitError(() => parseUnit(unit, { expect: dimensions }));
}

/** The Model's units, refused when its amount is not its concentration's. */
function modelUnitsProblem(units: PublishedModelFile["units"]): string | null {
  return unitError(() => {
    const concentration = parseUnit(units.concentration);
    const amount = parseUnit(units.amount);
    const basis = pkParameterUnits({ time: parseUnit(units.time), concentration, dose: amount });
    if (basis.doseBasis.symbol !== amount.symbol) {
      throw new UnitError(
        `units: the amount is in ${amount.symbol} but concentrations are in ${concentration.symbol}; give the amount in ${basis.doseBasis.symbol}, so that volumes are in ${basis.volume.symbol}.`,
      );
    }
  });
}

/**
 * A parameter's unit in the Model, by the dimension of the unit the paper
 * gives it in, as R takes it. Throws UnitError for a unit that is not a
 * volume, flow, rate constant or time.
 */
export function parameterUnit(units: PublishedModelFile["units"], written: string): string {
  const pk = pkParameterUnits({
    time: parseUnit(units.time),
    concentration: parseUnit(units.concentration),
    dose: parseUnit(units.amount),
  });
  const unit = parseUnit(written, { expect: ["volume", "flow", "1/time", "time"] });
  switch (unit.dimension) {
    case "volume":
      return pk.volume.symbol;
    case "flow":
      return pk.clearance.symbol;
    case "1/time":
      return pk.rateConstant.symbol;
    default:
      return pk.time.symbol;
  }
}

/**
 * The unit the Model computes a covariate or parameter result in, as R
 * takes it, so that R converts it to the paper's unit (an exposure result is
 * converted from the Model's own units). Throws UnitError when the paper's
 * unit cannot be one.
 */
export function reproductionUnit(
  file: Pick<PublishedModelFile, "covariates" | "units">,
  check: Exclude<Reproduction, { kind: "exposure" }>,
): string {
  if (check.kind === "parameter") return parameterUnit(file.units, check.unit);
  const definition = file.covariates[check.name];
  const unit = definition?.unit;
  if (unit === undefined) return parseUnit(check.unit, { expect: ["dimensionless"] }).symbol;
  const inModel = parseUnit(unit);
  parseUnit(check.unit, { expect: [inModel.dimension as WrittenDimension] });
  return inModel.symbol;
}

function reproductionUnitProblem(file: PublishedModelFile, check: Reproduction): string | null {
  switch (check.kind) {
    case "exposure":
      return unitError(() =>
        check.metric === "auc24"
          ? parseAucUnit(check.unit)
          : parseUnit(check.unit, { expect: ["concentration"] }),
      );
    case "covariate":
      if (file.covariates[check.name] === undefined)
        return `${check.name} is not a covariate of the Model.`;
      return unitError(() => reproductionUnit(file, check));
    case "parameter":
      return unitError(() => reproductionUnit(file, check));
  }
}

/** The names the Model text uses, as identifiers. */
function identifiers(code: string): ReadonlySet<string> {
  return new Set(code.replace(/#.*$/gm, "").match(/[A-Za-z.][A-Za-z0-9._]*/g) ?? []);
}

function covariateProblems(name: string, definition: CovariateDefinition): string[] {
  if ("derived" in definition) {
    const dimension = FORMULAS[definition.derived.formula].dimension;
    const problem = unitProblem(definition.unit, [dimension]);
    return problem === null ? [] : [`covariate ${name}: ${problem}`];
  }
  const input = INPUTS[definition.input];
  if (input.kind === "quantity") {
    if (definition.values !== undefined)
      return [`covariate ${name}: ${definition.input} is a quantity; give a unit, not values.`];
    if (definition.unit === undefined)
      return [`covariate ${name}: give the unit the Model uses ${definition.input} in.`];
    const problem = unitProblem(definition.unit, input.dimensions);
    return problem === null ? [] : [`covariate ${name}: ${problem}`];
  }
  const expected = input.kind === "code" ? input.values : ["false", "true"];
  if (definition.unit !== undefined)
    return [`covariate ${name}: ${definition.input} has no unit; give its values.`];
  const given = Object.keys(definition.values ?? {}).sort();
  if (given.join() !== [...expected].sort().join()) {
    return [
      `covariate ${name}: give the number the Model uses for each of ${expected.join(", ")}.`,
    ];
  }
  return [];
}

function defaultProblem(name: InputName, value: unknown): string | null {
  const parsed = patientInputs.safeParse({ [name]: value });
  return parsed.success
    ? null
    : `default for ${name}: ${parsed.error.issues.map((i) => i.message).join("; ")}`;
}

/** Everything wrong with a Published Model file beyond its schema, each in words. */
export function modelProblems(file: PublishedModelFile): string[] {
  const problems: string[] = [];
  const code = file.model.join("\n");
  const used = identifiers(code);
  const inputs = neededInputs(file);
  const covariateNames = Object.keys(file.covariates);

  for (const [name, definition] of Object.entries(file.covariates)) {
    problems.push(...covariateProblems(name, definition));
    if (!used.has(name)) problems.push(`covariate ${name} is not used by the Model text.`);
  }
  for (const range of file.population.ranges) {
    const covariate = file.covariates[range.of];
    if (!isInputName(range.of) && covariate === undefined) {
      problems.push(`population range of ${range.of}: not an input or a covariate of the Model.`);
    }
    if (range.minimum === undefined && range.maximum === undefined) {
      problems.push(`population range of ${range.of}: give a minimum, a maximum or both.`);
    }
  }
  const units = modelUnitsProblem(file.units);
  if (units !== null) problems.push(units);
  for (const [name, documented] of Object.entries(file.defaults)) {
    if (!inputs.includes(name as InputName))
      problems.push(`default for ${name}: the Model does not use ${name}.`);
    const problem = defaultProblem(name as InputName, documented.value);
    if (problem !== null) problems.push(problem);
  }
  for (const [name, parameter] of Object.entries(file.parameters)) {
    if (!used.has(name)) problems.push(`parameter ${name} is not a name in the Model text.`);
    if (units === null) {
      const problem = unitError(() => parameterUnit(file.units, parameter.unit));
      if (problem !== null) problems.push(`parameter ${name}: ${problem}`);
    }
  }
  file.reproduces.forEach((check, index) => {
    const where = `reproduces[${String(index)}]`;
    const { inputs: atInputs, covariates: atCovariates } = check.at;
    if ((atInputs === undefined) === (atCovariates === undefined)) {
      problems.push(`${where}: give the patient as inputs or as covariates, not both or neither.`);
    }
    if (atInputs !== undefined) {
      const missing = checkPatient({ inputs, defaults: file.defaults }, atInputs).missing;
      if (missing.length > 0)
        problems.push(`${where}: no value or documented default for ${missing.join(", ")}.`);
    }
    if (atCovariates !== undefined) {
      const missing = covariateNames.filter((name) => !(name in atCovariates));
      const unknown = Object.keys(atCovariates).filter((name) => !covariateNames.includes(name));
      if (missing.length > 0)
        problems.push(`${where}: no value for covariate ${missing.join(", ")}.`);
      if (unknown.length > 0)
        problems.push(`${where}: ${unknown.join(", ")} is not a covariate of the Model.`);
    }
    if (check.kind === "parameter" && !used.has(check.name)) {
      problems.push(`${where}: ${check.name} is not a name in the Model text.`);
    }
    if (units === null) {
      const unit = reproductionUnitProblem(file, check);
      if (unit !== null) problems.push(`${where}: ${unit}`);
    }
  });
  return problems;
}

export function publishedModel(file: PublishedModelFile): PublishedModel {
  return { ...file, code: file.model.join("\n"), inputs: neededInputs(file) };
}

/** The patient's inputs with the documented default of each one missing. */
export function withDefaults(
  model: Pick<PublishedModel, "inputs" | "defaults">,
  inputs: PatientInputs,
): PatientInputs {
  const filled: Record<string, PatientInputs[string]> = { ...inputs };
  for (const used of checkPatient(model, inputs).defaults) filled[used.input] = used.value;
  return filled;
}

/** A documented default the check used for a missing input, with the paper's words. */
export interface DefaultUsed {
  readonly input: InputName;
  readonly value: PatientInputs[string];
  readonly words: string;
  readonly location: string;
}

export interface PatientCheck {
  /** Inputs the Model needs that the patient lacks and the paper gives no default for. */
  readonly missing: readonly InputName[];
  /** Documented defaults used for missing inputs. */
  readonly defaults: readonly DefaultUsed[];
}

/**
 * Check a patient's inputs against a Model: a missing input is never guessed,
 * only the paper's documented default is used, and always reported (D39).
 */
export function checkPatient(
  model: Pick<PublishedModel, "inputs" | "defaults">,
  inputs: PatientInputs,
): PatientCheck {
  const missing: InputName[] = [];
  const defaults: DefaultUsed[] = [];
  for (const input of model.inputs) {
    if (input in inputs) continue;
    const documented = model.defaults[input];
    if (documented === undefined) missing.push(input);
    else
      defaults.push({
        input,
        value: documented.value,
        words: documented.words,
        location: documented.location,
      });
  }
  return { missing, defaults };
}
