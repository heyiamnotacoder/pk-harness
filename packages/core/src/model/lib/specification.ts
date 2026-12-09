/**
 * The Model Specification (D16, format 1): a structured description of a
 * Population PK Model from which R builds the nlmixr2 model. It describes the
 * Model only; how the Model is fitted (estimation method, BLQ handling, what
 * it was derived from) is the fitting Tool's input. Symbolic: units are
 * checked for their dimension here and converted in R.
 */
import { z } from "zod";
import { parseUnit, UnitError, type WrittenDimension } from "../../units/index.ts";

/** Every parameter a Specification can have, in the order they are listed. */
export const MODEL_PARAMETERS = [
  "CL",
  "VMAX",
  "KM",
  "VC",
  "Q",
  "VP",
  "Q2",
  "VP2",
  "KA",
  "D1",
  "TLAG",
] as const;
export type ModelParameter = (typeof MODEL_PARAMETERS)[number];

/** The dimension of each parameter's unit. */
export const PARAMETER_DIMENSIONS: Readonly<Record<ModelParameter, readonly WrittenDimension[]>> = {
  CL: ["flow"],
  VMAX: ["mass/time", "amount/time"],
  KM: ["concentration"],
  VC: ["volume"],
  Q: ["flow"],
  VP: ["volume"],
  Q2: ["flow"],
  VP2: ["volume"],
  KA: ["1/time"],
  D1: ["time"],
  TLAG: ["time"],
};

export const ABSORPTION_KINDS = ["first-order", "zero-order"] as const;
export const ELIMINATION_KINDS = ["linear", "michaelis-menten"] as const;
export const COVARIATE_FORMS = ["power", "linear", "exponential", "categorical"] as const;
export const RESIDUAL_ERROR_TYPES = ["additive", "proportional", "combined"] as const;

const structure = z
  .object({
    compartments: z
      .union([z.literal(1), z.literal(2), z.literal(3)])
      .describe("Number of compartments: 1, 2 or 3."),
    absorption: z
      .enum(ABSORPTION_KINDS)
      .optional()
      .describe(
        "How an extravascular dose is absorbed. Leave it out for IV doses (iv-bolus, iv-infusion); it must agree with the route recorded with the Dataset.",
      ),
    lag: z.boolean().optional().describe("Adds an absorption lag time (TLAG). Default: false."),
    elimination: z
      .enum(ELIMINATION_KINDS)
      .describe("Linear (CL) or Michaelis–Menten (VMAX and KM) elimination."),
  })
  .strict();

export type ModelStructure = z.input<typeof structure>;

const quantity = z
  .object({
    value: z.number().positive(),
    unit: z.string().min(1).describe("Any unit of the right kind, such as L/h, mL/min or 1/h."),
  })
  .strict();

/** The highest CV% a Specification takes as an initial value. */
const MAX_CV = 1000;

const parameter = z
  .object({
    initial: quantity
      .optional()
      .describe(
        "Initial value with its unit. Leave it out to have it derived from the Dataset in R and recorded with the fit.",
      ),
    fixed: z
      .boolean()
      .optional()
      .describe("Keep the parameter at its initial value instead of estimating it."),
    variability: z
      .object({
        cv: z
          .number()
          .positive()
          .max(MAX_CV)
          .optional()
          .describe("Initial between-subject variability as CV%. Default: 30."),
      })
      .strict()
      .optional()
      .describe("Estimate exponential between-subject variability on this parameter."),
  })
  .strict();

/** One covariate effect as a Specification writes it, also on its own (a covariate search's effects to test). */
export const covariateEffect = z
  .object({
    parameter: z.enum(MODEL_PARAMETERS),
    column: z.string().min(1).describe("A covariate column of the Dataset."),
    form: z
      .enum(COVARIATE_FORMS)
      .describe(
        "power: (x/ref)^θ; linear: 1 + θ·(x − ref); exponential: exp(θ·(x − ref)); categorical: a factor exp(θ) for each code other than the reference.",
      ),
    reference: z
      .union([z.number(), z.literal("median")])
      .optional()
      .describe(
        "Reference value in the column's unit, or median (computed in R; the default). For a categorical covariate, the code of the reference category.",
      ),
    initial: z.number().optional().describe("Initial value of θ. Default chosen in R."),
    fixed: z.boolean().optional().describe("Keep θ at its initial value."),
  })
  .strict();

const residualError = z
  .object({
    type: z.enum(RESIDUAL_ERROR_TYPES),
    additive: quantity
      .optional()
      .describe("Initial SD of the additive part, in a concentration unit."),
    proportional: z
      .number()
      .positive()
      .optional()
      .describe("Initial SD of the proportional part, as a fraction (0.1 for 10%)."),
  })
  .strict();

const shape = z
  .object({
    format: z.literal(1),
    label: z.string().max(200).optional().describe("A short name for people."),
    structure,
    parameters: z
      .partialRecord(z.enum(MODEL_PARAMETERS), parameter)
      .describe("Exactly the parameters the structure needs, by name."),
    correlations: z
      .array(z.tuple([z.enum(MODEL_PARAMETERS), z.enum(MODEL_PARAMETERS)]))
      .optional()
      .describe("Pairs of parameters with variability whose random effects are correlated."),
    covariates: z.array(covariateEffect).optional(),
    residualError,
  })
  .strict();

/** A Model Specification, format 1, as written. */
export type ModelSpecification = z.output<typeof shape>;

/** One covariate effect of a Specification. */
export type CovariateEffect = z.output<typeof covariateEffect>;

/** The parameters a structure needs, in their listed order. */
export function modelParameters(structure: ModelStructure): ModelParameter[] {
  const names: ModelParameter[] = structure.elimination === "linear" ? ["CL"] : ["VMAX", "KM"];
  names.push("VC");
  if (structure.compartments >= 2) names.push("Q", "VP");
  if (structure.compartments === 3) names.push("Q2", "VP2");
  if (structure.absorption === "first-order") names.push("KA");
  if (structure.absorption === "zero-order") names.push("D1");
  if (structure.lag === true && structure.absorption !== undefined) names.push("TLAG");
  return names;
}

const COMPARTMENTS = { 1: "one", 2: "two", 3: "three" } as const;

/** "CL, VC and KA". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

/** A structure in words: "two-compartment Model with first-order absorption and linear elimination". */
export function describeStructure(structure: ModelStructure): string {
  const parts = [
    ...(structure.absorption === undefined ? [] : [`${structure.absorption} absorption`]),
    ...(structure.lag === true ? ["an absorption lag"] : []),
    `${structure.elimination === "linear" ? "linear" : "Michaelis–Menten"} elimination`,
  ];
  return `${COMPARTMENTS[structure.compartments]}-compartment Model with ${listNames(parts)}`;
}

type Issues = z.core.$RefinementCtx;

function unitIssue(
  ctx: Issues,
  path: (string | number)[],
  unit: string,
  expect: readonly WrittenDimension[],
): void {
  try {
    parseUnit(unit, { expect });
  } catch (error) {
    if (!(error instanceof UnitError)) throw error;
    ctx.addIssue({ code: "custom", path, message: error.message });
  }
}

function checkParameters(spec: ModelSpecification, ctx: Issues): ModelParameter[] {
  const needed = modelParameters(spec.structure);
  const given = MODEL_PARAMETERS.filter((name) => spec.parameters[name] !== undefined);
  const model = describeStructure(spec.structure);
  for (const name of needed.filter((n) => !given.includes(n))) {
    ctx.addIssue({
      code: "custom",
      path: ["parameters", name],
      message: `A ${model} needs ${name}.`,
    });
  }
  for (const name of given.filter((n) => !needed.includes(n))) {
    ctx.addIssue({
      code: "custom",
      path: ["parameters", name],
      message: `${name} is not a parameter of a ${model}, which has ${listNames(needed)}.`,
    });
  }
  for (const name of given) {
    const p = spec.parameters[name];
    if (p === undefined) continue;
    if (p.initial !== undefined) {
      unitIssue(
        ctx,
        ["parameters", name, "initial", "unit"],
        p.initial.unit,
        PARAMETER_DIMENSIONS[name],
      );
    } else if (p.fixed === true) {
      ctx.addIssue({
        code: "custom",
        path: ["parameters", name],
        message: "A fixed parameter needs its initial value.",
      });
    }
  }
  return needed;
}

function checkCorrelations(spec: ModelSpecification, ctx: Issues): void {
  const seen = new Set<string>();
  (spec.correlations ?? []).forEach(([a, b], index) => {
    const path = ["correlations", index];
    if (a === b) {
      ctx.addIssue({
        code: "custom",
        path,
        message: "A parameter cannot be correlated with itself.",
      });
      return;
    }
    const without = [a, b].filter((name) => spec.parameters[name]?.variability === undefined);
    if (without.length > 0) {
      const verb = without.length === 1 ? "has" : "have";
      ctx.addIssue({
        code: "custom",
        path,
        message: `${listNames(without)} ${verb} no variability to correlate.`,
      });
      return;
    }
    const [first, second] = MODEL_PARAMETERS.filter((name) => name === a || name === b);
    const key = `${String(first)}/${String(second)}`;
    if (seen.has(key)) {
      ctx.addIssue({
        code: "custom",
        path,
        message: `${String(first)} and ${String(second)} are already correlated.`,
      });
    }
    seen.add(key);
  });
}

function checkCovariates(spec: ModelSpecification, needed: readonly ModelParameter[], ctx: Issues) {
  const seen = new Set<string>();
  (spec.covariates ?? []).forEach((effect, index) => {
    const path = ["covariates", index];
    if (!needed.includes(effect.parameter)) {
      ctx.addIssue({
        code: "custom",
        path: [...path, "parameter"],
        message: `${effect.parameter} is not a parameter of this Model.`,
      });
    }
    if (effect.form === "categorical" && typeof effect.reference !== "number") {
      ctx.addIssue({
        code: "custom",
        path: [...path, "reference"],
        message:
          effect.reference === "median"
            ? "A categorical covariate needs the code of its reference category, not the median."
            : "A categorical covariate needs the code of its reference category.",
      });
    }
    if (effect.fixed === true && effect.initial === undefined) {
      ctx.addIssue({
        code: "custom",
        path,
        message: "A fixed covariate effect needs its initial value.",
      });
    }
    const key = `${effect.parameter}/${effect.column}`;
    if (seen.has(key)) {
      ctx.addIssue({
        code: "custom",
        path,
        message: `${effect.parameter} already has an effect of ${effect.column}.`,
      });
    }
    seen.add(key);
  });
}

function checkResidualError(spec: ModelSpecification, ctx: Issues): void {
  const { type, additive, proportional } = spec.residualError;
  if (additive !== undefined) {
    if (type === "proportional") {
      ctx.addIssue({
        code: "custom",
        path: ["residualError", "additive"],
        message: "A proportional error model has no additive part.",
      });
    } else {
      unitIssue(ctx, ["residualError", "additive", "unit"], additive.unit, ["concentration"]);
    }
  }
  if (proportional !== undefined && type === "additive") {
    ctx.addIssue({
      code: "custom",
      path: ["residualError", "proportional"],
      message: "An additive error model has no proportional part.",
    });
  }
}

/** A Model Specification, format 1, with every rule that ties its parts together. */
export const modelSpecification = shape.superRefine((spec, ctx) => {
  if (spec.structure.lag === true && spec.structure.absorption === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["structure", "lag"],
      message: "Only a Model with absorption can have an absorption lag.",
    });
  }
  const needed = checkParameters(spec, ctx);
  checkCorrelations(spec, ctx);
  checkCovariates(spec, needed, ctx);
  checkResidualError(spec, ctx);
});

/**
 * The Specification with these covariate effects after its own, checked
 * again as a whole (an effect a parameter already has of that column is
 * refused).
 */
export function withCovariateEffects(
  spec: ModelSpecification,
  effects: readonly CovariateEffect[],
): ModelSpecification {
  if (effects.length === 0) return spec;
  return modelSpecification.parse({
    ...spec,
    covariates: [...(spec.covariates ?? []), ...effects],
  });
}

/** What a fit estimated, as `withInitialEstimates` reads it, each value in its own unit. */
export interface ModelEstimates {
  readonly parameters: readonly {
    readonly name: ModelParameter;
    /** In `unit`. */
    readonly estimate: number | null;
    readonly unit: string;
    readonly fixed: boolean;
    readonly variability: { readonly cv: number | null } | null;
  }[];
  readonly covariateEffects: readonly {
    readonly parameter: ModelParameter;
    readonly column: string;
    readonly form: string;
    readonly reference: number;
    /** The category, for a categorical effect. */
    readonly level: number | null;
    readonly estimate: number | null;
    readonly fixed: boolean;
  }[];
  readonly residualError: {
    readonly additive?: { readonly estimate: number; readonly unit: string } | undefined;
    readonly proportional?: { readonly estimate: number } | undefined;
  };
}

const positive = (x: number | null | undefined): x is number =>
  x !== null && x !== undefined && Number.isFinite(x) && x > 0;

/**
 * The Specification started where a fit of a Model like it ended: each
 * estimated typical value, CV%, covariate θ (the same effect: parameter,
 * column, form and, when given as a number, reference) and residual error SD the fit has an estimate
 * for becomes its initial value. Fixed values stay, and so does whatever the
 * fit did not estimate, such as an effect it did not have. Two things cannot
 * start at the fit's estimates, as a Specification holds no initial value for
 * them: a categorical effect with more than one category besides the
 * reference (one initial θ serves them all), and the correlation of
 * correlated random effects. A CV% above the Specification's limit starts at
 * the limit.
 */
export function withInitialEstimates(
  spec: ModelSpecification,
  estimates: ModelEstimates,
): ModelSpecification {
  const parameters = Object.fromEntries(
    Object.entries(spec.parameters).map(([name, p]) => {
      const fitted = estimates.parameters.find((e) => e.name === name);
      if (fitted === undefined || p.fixed === true) return [name, p];
      const cv = fitted.variability?.cv;
      return [
        name,
        {
          ...p,
          ...(positive(fitted.estimate)
            ? { initial: { value: fitted.estimate, unit: fitted.unit } }
            : {}),
          ...(p.variability !== undefined && positive(cv)
            ? {
                variability: {
                  ...p.variability,
                  cv: Math.min(MAX_CV, cv),
                },
              }
            : {}),
        },
      ];
    }),
  );
  const covariates = spec.covariates?.map((effect) => {
    if (effect.fixed === true) return effect;
    const fitted = estimates.covariateEffects.filter(
      (e) =>
        e.parameter === effect.parameter &&
        e.column === effect.column &&
        e.form === effect.form &&
        // A median reference is computed in R, so any number is its value.
        (typeof effect.reference !== "number" || e.reference === effect.reference) &&
        !e.fixed,
    );
    const estimate = fitted.length === 1 ? fitted[0]?.estimate : null;
    return estimate === null || estimate === undefined || !Number.isFinite(estimate)
      ? effect
      : { ...effect, initial: estimate };
  });
  const { additive, proportional } = estimates.residualError;
  const residual = spec.residualError;
  return modelSpecification.parse({
    ...spec,
    parameters,
    ...(covariates === undefined ? {} : { covariates }),
    residualError: {
      ...residual,
      ...(residual.additive !== undefined && positive(additive?.estimate)
        ? { additive: { value: additive.estimate, unit: additive.unit } }
        : {}),
      ...(residual.proportional !== undefined && positive(proportional?.estimate)
        ? { proportional: proportional.estimate }
        : {}),
    },
  });
}
