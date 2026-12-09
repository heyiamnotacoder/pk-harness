/**
 * The patient inputs Published Models ask for: one shared vocabulary, so that
 * several Models of a drug ask for the same patient once (D39). A quantity is
 * given with its unit, checked here by dimension and converted in R; a code
 * is one of its listed values; a yes-or-no input is a boolean.
 */
import { parseUnit, substanceOf, UnitError, type WrittenDimension } from "../../units/index.ts";

interface QuantityInput {
  readonly kind: "quantity";
  readonly dimensions: readonly WrittenDimension[];
  /**
   * For a concentration that cannot be converted between mass and moles
   * (only creatinine's molar mass is known): the substance it must count.
   */
  readonly substance?: "mass";
  readonly description: string;
}

interface CodeInput {
  readonly kind: "code";
  readonly values: readonly string[];
  readonly description: string;
}

interface BooleanInput {
  readonly kind: "boolean";
  readonly description: string;
}

export type InputDefinition = QuantityInput | CodeInput | BooleanInput;

export const INPUTS = {
  age: {
    kind: "quantity",
    dimensions: ["time"],
    description: "Age, such as 54 y.",
  },
  sex: {
    kind: "code",
    values: ["female", "male"],
    description: "Sex as the source papers recorded it: female or male.",
  },
  weight: {
    kind: "quantity",
    dimensions: ["mass"],
    description: "Total body weight, such as 72 kg.",
  },
  height: {
    kind: "quantity",
    dimensions: ["length"],
    description: "Height, such as 175 cm.",
  },
  serumCreatinine: {
    kind: "quantity",
    dimensions: ["concentration"],
    description: "Serum creatinine, such as 0.9 mg/dL or 80 umol/L.",
  },
  albumin: {
    kind: "quantity",
    dimensions: ["concentration"],
    substance: "mass",
    description: "Serum albumin, such as 34 g/L or 3.4 g/dL.",
  },
  dialysis: {
    kind: "boolean",
    description: "Whether the patient is on haemodialysis.",
  },
} as const satisfies Record<string, InputDefinition>;

export type InputName = keyof typeof INPUTS;

export const INPUT_NAMES = Object.keys(INPUTS) as readonly InputName[];

export function isInputName(name: string): name is InputName {
  return Object.hasOwn(INPUTS, name);
}

/**
 * What is wrong with a unit for a quantity input, in words, or null: its
 * dimension, and for an input that must count mass, a molar unit.
 */
export function inputUnitProblem(name: InputName, unit: string): string | null {
  const definition: InputDefinition = INPUTS[name];
  if (definition.kind !== "quantity") return `${name} has no unit.`;
  try {
    const parsed = parseUnit(unit, { expect: definition.dimensions });
    if (definition.substance === "mass" && substanceOf(parsed) !== "mass") {
      return `"${unit}" is a molar concentration; give ${name} in a mass concentration unit, such as g/L.`;
    }
    return null;
  } catch (error) {
    if (error instanceof UnitError) return error.message;
    throw error;
  }
}
