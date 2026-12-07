/**
 * Regimens, Exposure Targets and the simulated population (D42), as the
 * Tools that simulate them take them. Symbolic: units are checked for their
 * dimension here, and every time, dose and threshold is converted in R.
 */
import { z } from "zod";
import { amount, aucQuantity, concentration, duration, quantity, timePoint } from "./quantity.ts";

/** Limits on one simulation: the schemas hold the counts, `simulationProblems` the subject-simulations. */
export const SIMULATION_LIMITS = {
  regimens: 12,
  targets: 10,
  mics: 20,
  /** Regimens × subjects × replicates in one call. */
  subjectSimulations: 1_000_000,
  subjects: { min: 100, max: 10_000, default: 1000 },
  replicates: { min: 10, max: 1000 },
} as const;

/** A Regimen's or a target's name: lower-case letters, digits and hyphens, starting with a letter. */
export const simulationName = z
  .string()
  .regex(
    /^[a-z][a-z0-9-]*$/,
    "Use lower-case letters, digits and hyphens, starting with a letter, such as q12h-1g.",
  )
  .max(40);

export const regimen = z
  .object({
    name: simulationName.describe("A name for the Regimen, such as q12h-1g."),
    dose: amount.describe("Each dose."),
    interval: duration.describe("Time between the starts of two doses."),
    doses: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .optional()
      .describe(
        "How many doses are given. Default: one every interval for as many full intervals as fit in the simulated duration.",
      ),
    loadingDose: amount.optional().describe("The first dose, when it differs from the others."),
    infusionDuration: duration
      .optional()
      .describe(
        "Give each dose as an infusion of this length. Only for IV Models; leave it out for IV boluses.",
      ),
  })
  .strict();

export type Regimen = z.output<typeof regimen>;

export const TARGET_WINDOWS = ["last-interval", "last-24h"] as const;

export const targetWindow = z
  .union([
    z.enum(TARGET_WINDOWS),
    z
      .object({
        from: timePoint.describe("Start, as time after the first dose."),
        to: duration.describe("End, as time after the first dose."),
      })
      .strict(),
  ])
  .describe(
    "last-interval: from the last dose to one interval later. last-24h: the 24 hours ending there (for daily targets such as AUC24). Or { from, to } after the first dose. Default: last-interval.",
  );

export type TargetWindow = z.output<typeof targetWindow>;

const common = {
  name: simulationName.describe("A name for the target, such as auc24."),
  window: targetWindow.optional(),
  unboundFraction: z
    .number()
    .positive()
    .max(1)
    .optional()
    .describe("Multiply concentrations by this fraction before comparing (free drug)."),
};

const percent = z.number().positive().max(100);
const mics = z
  .array(concentration)
  .min(1)
  .max(SIMULATION_LIMITS.mics)
  .describe("The MICs to evaluate the target at, each giving its own probability.");

/** The metrics an Exposure Target can be on. */
export const TARGET_METRICS = [
  "auc",
  "cmax",
  "cmin",
  "time-above",
  "auc-mic",
  "cmax-mic",
  "cmin-mic",
  "time-above-mic",
] as const;
export type TargetMetric = (typeof TARGET_METRICS)[number];

const range = <T extends z.ZodType>(bound: T) => ({
  minimum: bound.optional().describe("Exposure at least this."),
  maximum: bound.optional().describe("Exposure at most this."),
});

const concentrationBound = quantity(
  ["concentration"],
  "A concentration unit, such as mg/L or ug/mL.",
);

export const exposureTarget = z
  .discriminatedUnion("metric", [
    z.object({ ...common, metric: z.literal("auc"), ...range(aucQuantity) }).strict(),
    z.object({ ...common, metric: z.literal("cmax"), ...range(concentrationBound) }).strict(),
    z.object({ ...common, metric: z.literal("cmin"), ...range(concentrationBound) }).strict(),
    z
      .object({
        ...common,
        metric: z.literal("time-above"),
        concentration: concentration.describe("The concentration to stay above."),
        minimumPercent: percent.describe("At least this % of the window above it."),
      })
      .strict(),
    z
      .object({
        ...common,
        metric: z.enum(["auc-mic", "cmax-mic", "cmin-mic"]),
        mics,
        minimumRatio: z
          .number()
          .positive()
          .describe("The ratio to the MIC at least this; AUC/MIC is in hours."),
      })
      .strict(),
    z
      .object({
        ...common,
        metric: z.literal("time-above-mic"),
        mics,
        minimumPercent: percent.describe("At least this % of the window above the MIC."),
      })
      .strict(),
  ])
  .superRefine((target, ctx) => {
    if (
      (target.metric === "auc" || target.metric === "cmax" || target.metric === "cmin") &&
      target.minimum === undefined &&
      target.maximum === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Give a minimum, a maximum or both.",
      });
    }
  });

export type ExposureTarget = z.output<typeof exposureTarget>;

const statedValue = z.union([
  z.number().describe("A value of a coded column, which has no unit."),
  z
    .object({ value: z.number(), unit: z.string().min(1) })
    .strict()
    .describe("A value with its unit, converted to the column's unit."),
]);

export const simulatedPopulation = z
  .object({
    subjects: z
      .number()
      .int()
      .min(SIMULATION_LIMITS.subjects.min)
      .max(SIMULATION_LIMITS.subjects.max)
      .default(SIMULATION_LIMITS.subjects.default)
      .describe("Simulated subjects (per replicate trial under uncertainty). Default: 1000."),
    covariates: z
      .union([z.literal("dataset"), z.record(z.string(), statedValue)])
      .optional()
      .describe(
        'Only for a Model with covariates: "dataset" to give each simulated subject the covariates of a Dataset subject drawn at random, or a value for every covariate column the Model uses, such as { "WT": { "value": 70, "unit": "kg" } }.',
      ),
  })
  .strict();

export type SimulatedPopulation = z.output<typeof simulatedPopulation>;

export const parameterUncertainty = z
  .object({
    replicates: z
      .number()
      .int()
      .min(SIMULATION_LIMITS.replicates.min)
      .max(SIMULATION_LIMITS.replicates.max)
      .describe(
        "Replicate trials, each drawing the typical values from the fit's covariance matrix.",
      ),
  })
  .strict();

export type ParameterUncertainty = z.output<typeof parameterUncertainty>;
