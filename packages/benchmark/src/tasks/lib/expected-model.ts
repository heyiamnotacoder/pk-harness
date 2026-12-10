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

/**
 * The mean absorption time, TLAG + 1/KA (1/KA without a lag): what a Model
 * with an absorption lag and one without share, since the lag takes up part
 * of the delay KA alone describes. Only for first-order absorption.
 */
export const MEAN_ABSORPTION_TIME = "MAT";

const residualErrorType = z.enum(["additive", "proportional", "combined"]);

/**
 * Variations of the expert's Model that an expert would accept in its place
 * when they fit the Dataset at least as well: an AIC no higher than the
 * expert's Model's, within the margin. Every other aspect must still match,
 * except that an accepted lag may carry between-subject variability.
 */
const accepted = z
  .object({
    /** The AIC of pk-harness's FOCEi fit of the expert's Model to the task's Dataset; the scripted expert's fit reproduces it. */
    aic: z.number(),
    /** The observation records that fit used: a variation's AIC is compared only from a fit to as many. */
    observations: z.number().int().positive(),
    /** How far above the expert's AIC a variation's may be: within 2, two Models have about the same support. */
    aicMargin: z.number().nonnegative().default(2),
    /** An absorption lag may be added. */
    lag: z.boolean().default(false),
    /** Residual error types accepted besides the expert's. */
    residualErrors: z.array(residualErrorType).default([]),
  })
  .strict();

const estimate = z
  .object({
    /** A typical value of the fit's `parameters`, or MAT, the mean absorption time. */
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
    residualError: residualErrorType,
    estimates: z.array(estimate),
    /** Left out, only the expert's Model matches. */
    accepted: accepted.optional(),
  })
  .strict()
  .superRefine((model, context) => {
    const { structure } = model;
    if (model.accepted?.lag === true && (structure.absorption === undefined || structure.lag)) {
      context.addIssue({
        code: "custom",
        message: "An absorption lag can be accepted only for a Model with absorption and no lag.",
        path: ["accepted", "lag"],
      });
    }
    if (model.accepted?.residualErrors.includes(model.residualError) === true) {
      context.addIssue({
        code: "custom",
        message: "Accepted residual errors are those besides the expert's own residual error.",
        path: ["accepted", "residualErrors"],
      });
    }
    if (model.accepted?.lag === true && model.estimates.some((e) => e.parameter === "KA")) {
      context.addIssue({
        code: "custom",
        message: `With an absorption lag accepted, compare the absorption as ${MEAN_ABSORPTION_TIME}, not KA, since a lag changes what KA describes.`,
        path: ["estimates"],
      });
    }
    model.estimates.forEach((e, index) => {
      if (e.parameter === MEAN_ABSORPTION_TIME && structure.absorption !== "first-order") {
        context.addIssue({
          code: "custom",
          message: `${MEAN_ABSORPTION_TIME}, the mean absorption time, needs first-order absorption.`,
          path: ["estimates", index, "parameter"],
        });
      }
    });
  });

export type ExpectedModel = z.output<typeof expectedModel>;
