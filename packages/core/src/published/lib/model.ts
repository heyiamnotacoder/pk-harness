/**
 * A Published Model as read from the library: its file, checked for what a
 * schema cannot see (covariates against inputs, units, the Model text and the
 * paper's results), the patient inputs it needs, and checking a patient
 * against it (D39).
 */
import { parseUnit, UnitError, type WrittenDimension } from "../../units/index.ts";
import { FORMULAS } from "./formulas.ts";
import { INPUTS, isInputName, type InputName } from "./inputs.ts";
import { patientInputs, type PatientInputs } from "./patient.ts";
import type { CovariateDefinition, PublishedModelFile } from "./schema.ts";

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
  return (Object.keys(INPUTS) as InputName[]).filter((name) => needed.has(name));
}

function unitProblem(unit: string, dimensions: readonly WrittenDimension[]): string | null {
  try {
    parseUnit(unit, { expect: dimensions });
    return null;
  } catch (error) {
    if (error instanceof UnitError) return error.message;
    throw error;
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
  for (const [name, documented] of Object.entries(file.defaults)) {
    if (!inputs.includes(name as InputName))
      problems.push(`default for ${name}: the Model does not use ${name}.`);
    const problem = defaultProblem(name as InputName, documented.value);
    if (problem !== null) problems.push(problem);
  }
  file.reproduces.forEach((check, index) => {
    const where = `reproduces[${String(index)}]`;
    const { inputs: atInputs, covariates: atCovariates } = check.at;
    if ((atInputs === undefined) === (atCovariates === undefined)) {
      problems.push(`${where}: give the patient as inputs or as covariates, not both or neither.`);
    }
    if (atInputs !== undefined) {
      const parsed = patientInputs.safeParse(atInputs);
      if (!parsed.success)
        problems.push(...parsed.error.issues.map((i) => `${where}: ${i.message}`));
      else {
        const missing = checkPatient({ inputs, defaults: file.defaults }, parsed.data).missing;
        if (missing.length > 0)
          problems.push(`${where}: no value or documented default for ${missing.join(", ")}.`);
      }
    }
    if (atCovariates !== undefined) {
      const missing = covariateNames.filter((name) => !(name in atCovariates));
      const unknown = Object.keys(atCovariates).filter((name) => !covariateNames.includes(name));
      if (missing.length > 0)
        problems.push(`${where}: no value for covariate ${missing.join(", ")}.`);
      if (unknown.length > 0)
        problems.push(`${where}: ${unknown.join(", ")} is not a covariate of the Model.`);
    }
    if (check.kind === "covariate" && file.covariates[check.name] === undefined) {
      problems.push(`${where}: ${check.name} is not a covariate of the Model.`);
    }
    if (check.kind === "parameter" && !used.has(check.name)) {
      problems.push(`${where}: ${check.name} is not a name in the Model text.`);
    }
  });
  return problems;
}

export function publishedModel(file: PublishedModelFile): PublishedModel {
  return { ...file, code: file.model.join("\n"), inputs: neededInputs(file) };
}

/** A documented default the check used for a missing input, with the paper's words. */
export interface DefaultUsed {
  readonly input: InputName;
  readonly value: unknown;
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
