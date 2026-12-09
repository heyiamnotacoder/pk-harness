/**
 * The patient inputs Published Models ask for: one shared vocabulary, so that
 * several Models of a drug ask for the same patient once (D39). A quantity is
 * given with its unit, checked here by dimension and converted in R; a code
 * is one of its listed values; a yes-or-no input is a boolean.
 */
import type { WrittenDimension } from "../../units/index.ts";

interface QuantityInput {
  readonly kind: "quantity";
  readonly dimensions: readonly WrittenDimension[];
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
