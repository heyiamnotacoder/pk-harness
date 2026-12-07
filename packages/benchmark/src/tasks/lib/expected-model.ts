// A Model-building task's expected result (validation arm 3, second part):
// the expert's Final Model, which the Agent's Current Model is compared with
// at the end of a repetition.
import { z } from "zod";

/** Relative tolerance of an estimate when the task gives none. */
const DEFAULT_ESTIMATE_TOLERANCE = 0.1;

/** A Model parameter's name as a Specification writes it, such as CL or VC. */
const parameterName = z.string().regex(/^[A-Z][A-Z0-9]*$/, "Use a parameter name such as CL.");

const structure = z
  .object({
    compartments: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    /** Left out for IV doses, as in a Specification. */
    absorption: z.enum(["first-order", "zero-order"]).optional(),
    lag: z.boolean().default(false),
    elimination: z.enum(["linear", "michaelis-menten"]),
  })
  .strict();

const covariate = z
  .object({
    parameter: parameterName,
    column: z.string().min(1),
    form: z.enum(["power", "linear", "exponential", "categorical"]),
    /** The effect's θ, such as a power exponent, when the expert's value is known; not for a categorical effect, which has one θ per category. */
    estimate: z
      .object({
        value: z.number(),
        /** The largest accepted |actual − value| / |value|. */
        relativeTolerance: z.number().positive(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((effect) => effect.form !== "categorical" || effect.estimate === undefined, {
    error: "A categorical effect has one θ per category: give no estimate.",
    path: ["estimate"],
  });

const estimate = z
  .object({
    /** A typical value of the fit's `parameters`. */
    parameter: parameterName,
    value: z.number().positive(),
    /** The unit the fit reports it in; an estimate in another unit does not match. */
    unit: z.string().min(1),
    /** The largest accepted |actual − value| / value. */
    relativeTolerance: z.number().positive().default(DEFAULT_ESTIMATE_TOLERANCE),
  })
  .strict();

export const expectedModel = z
  .object({
    /** Where the expert's Model and its estimates come from. */
    source: z.string().min(1),
    structure,
    /** The parameters with between-subject variability. */
    variability: z.array(parameterName),
    /** Every covariate effect; none is `[]`. */
    covariates: z.array(covariate),
    residualError: z.enum(["additive", "proportional", "combined"]),
    estimates: z.array(estimate),
  })
  .strict();

export type ExpectedModel = z.output<typeof expectedModel>;
