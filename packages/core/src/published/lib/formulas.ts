/**
 * Derived Covariates: covariates a Published Model computes from the
 * patient's inputs by a named formula, with the options its paper used (D39).
 * Here are their names, the inputs each needs, its options and the dimension
 * of its result; R computes them (r/R/published.R), so every number comes
 * from R. A paper whose formula or option is missing adds it here and in R,
 * with a test against hand-computed values.
 */
import { z } from "zod";
import type { WrittenDimension } from "../../units/index.ts";
import { quantity } from "../../regimen/index.ts";
import type { InputName } from "./inputs.ts";

/** Which weight a formula uses. */
export const WEIGHTS = ["total", "ideal", "lean"] as const;
export type WeightKind = (typeof WEIGHTS)[number];

const weightNeeds = (weight: WeightKind): readonly InputName[] =>
  weight === "total" ? ["weight"] : ["weight", "height", "sex"];

const creatinine = quantity(["concentration"], "A concentration unit, such as mg/dL or umol/L.");
const flow = quantity(["flow"], "A flow unit, such as mL/min.");

const cockcroftGault = z
  .object({
    formula: z.literal("cockcroft-gault"),
    weight: z
      .enum(WEIGHTS)
      .describe(
        "The weight in the formula: total body weight, ideal (Devine) or lean (Janmahasatian).",
      ),
    creatinineFloor: creatinine
      .optional()
      .describe("Serum creatinine below this is raised to it first, as some papers did."),
    maximum: flow.optional().describe("Creatinine clearance above this is capped at it."),
  })
  .strict();

const idealBodyWeight = z.object({ formula: z.literal("ideal-body-weight") }).strict();
const leanBodyWeight = z.object({ formula: z.literal("lean-body-weight") }).strict();
const bodySurfaceArea = z.object({ formula: z.literal("body-surface-area") }).strict();

/** A Derived Covariate's formula and its options, exactly as the paper used them. */
export const derivation = z.discriminatedUnion("formula", [
  cockcroftGault,
  idealBodyWeight,
  leanBodyWeight,
  bodySurfaceArea,
]);
export type Derivation = z.output<typeof derivation>;
export type FormulaName = Derivation["formula"];

interface FormulaDefinition {
  readonly dimension: WrittenDimension;
  readonly needs: (derivation: Derivation) => readonly InputName[];
}

export const FORMULAS: Readonly<Record<FormulaName, FormulaDefinition>> = {
  /** Creatinine clearance by Cockcroft and Gault (Nephron 1976;16:31–41): (140 − age) × weight / (72 × serum creatinine in mg/dL), × 0.85 for women. */
  "cockcroft-gault": {
    dimension: "flow",
    needs: (d) => [
      "age",
      "sex",
      "serumCreatinine",
      ...(d.formula === "cockcroft-gault" ? weightNeeds(d.weight) : []),
    ],
  },
  /** Ideal body weight by Devine (Drug Intell Clin Pharm 1974;8:650–655): 50 kg for men, 45.5 kg for women, plus 2.3 kg per inch of height over 60 inches. */
  "ideal-body-weight": {
    dimension: "mass",
    needs: () => ["height", "sex"],
  },
  /** Lean body weight by Janmahasatian et al. (Clin Pharmacokinet 2005;44:1051–1065): 9270 × weight / (6680 + 216 × BMI) for men, / (8780 + 244 × BMI) for women. */
  "lean-body-weight": {
    dimension: "mass",
    needs: () => ["weight", "height", "sex"],
  },
  /** Body surface area by Du Bois and Du Bois (Arch Intern Med 1916;17:863–871): 0.007184 × weight (kg)^0.425 × height (cm)^0.725 m². */
  "body-surface-area": {
    dimension: "area",
    needs: () => ["weight", "height"],
  },
};

/** "Cockcroft-Gault with total body weight, serum creatinine of at least 1 mg/dL". */
export function describeDerivation(d: Derivation): string {
  switch (d.formula) {
    case "cockcroft-gault": {
      const parts = [
        `Cockcroft-Gault with ${d.weight === "total" ? "total" : d.weight} body weight`,
      ];
      if (d.creatinineFloor !== undefined) {
        parts.push(
          `serum creatinine raised to ${String(d.creatinineFloor.value)} ${d.creatinineFloor.unit} when lower`,
        );
      }
      if (d.maximum !== undefined) {
        parts.push(`capped at ${String(d.maximum.value)} ${d.maximum.unit}`);
      }
      return parts.join(", ");
    }
    case "ideal-body-weight":
      return "ideal body weight (Devine)";
    case "lean-body-weight":
      return "lean body weight (Janmahasatian)";
    case "body-surface-area":
      return "body surface area (Du Bois)";
  }
}
