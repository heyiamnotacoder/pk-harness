import { z } from "zod";
import { datasetUnits, DOSE_ROUTES, type Dataset, type DoseRoute } from "../../dataset/index.ts";
import { pkParameterUnits } from "../../units/index.ts";
import { defineTool } from "../../tool/index.ts";
import { infusionDurations } from "./infusion-durations.ts";
import { blqHandling, blqRuleFor, blqRuleInput, recordedBlqRule } from "./nca-blq.ts";
import { readProjectDataset } from "./project-dataset.ts";
import { statistics, value } from "./statistics.ts";

/** The Dataset columns NCA sends to R, with BLQ and LLOQ where the Dataset has them. */
const NCA_COLUMNS = ["ID", "TIME", "DV", "AMT", "EVID", "MDV"] as const;
const BLQ_COLUMNS = ["BLQ", "LLOQ"] as const;

const AUC_METHODS = ["linear", "linear-up-log-down"] as const;
const FLAGS = [
  "lambda-z-not-estimated",
  "adj-r-squared-low",
  "span-ratio-short",
  "auc-extrapolation-high",
  "auctau-extrapolated",
] as const;

/** Parameters reported per subject after a single dose. */
const SINGLE_DOSE_PARAMETERS = [
  "cmax",
  "tmax",
  "auclast",
  "aucinf",
  "aucPctExtrap",
  "halfLife",
  "lambdaZ",
  "cl",
  "vz",
] as const;

/** Parameters reported per subject at steady state. */
const STEADY_STATE_PARAMETERS = [
  "cmax",
  "tmax",
  "cmin",
  "ctau",
  "auctau",
  "cavg",
  "fluctuation",
  "swing",
  "halfLife",
  "lambdaZ",
  "accumulationIndex",
  "cl",
  "vz",
] as const;

/** The Dataset's records as R's NCA reads them: one array per column, BLQ and LLOQ where present. */
export function ncaRecords(dataset: Dataset): Record<string, readonly (number | null)[]> {
  const columns = [
    ...NCA_COLUMNS,
    ...BLQ_COLUMNS.filter((name) => dataset.values[name] !== undefined),
  ];
  return Object.fromEntries(columns.map((name) => [name, dataset.values[name] ?? []]));
}

const positiveTime = z.number().positive();

const input = z
  .object({
    route: z
      .enum(DOSE_ROUTES)
      .optional()
      .describe(
        "How the dose was given. iv-bolus back-extrapolates C0 and reports CL and Vz; iv-infusion (each infusion's duration comes from the Dataset's DUR column, else from infusionDuration) starts the curve from zero, or at steady state from the lowest concentration in the interval, and reports CL and Vz; extravascular (oral and other absorption routes) does the same as iv-infusion but reports CL/F and Vz/F. Default: the route recorded with the Dataset at import, else extravascular. Must match the recorded route, if there is one.",
      ),
    infusionDuration: positiveTime
      .optional()
      .describe(
        "For iv-infusion only, when the Dataset has no DUR column: how long every infusion ran, in the Dataset's TIME unit. A Dataset with DUR gives each infusion's own duration, so leave this out then. Recorded with the results; none of the reported parameters depends on it.",
      ),
    tau: positiveTime
      .optional()
      .describe(
        "The dosing interval, in the Dataset's TIME unit, for steady-state NCA: each subject's last dose is analysed over [dose, dose + tau], giving AUCtau, Cmax, Cmin, Ctau, Cavg, fluctuation, swing, the accumulation index, CLss and Vz. Required when subjects have more than one dose; without it, NCA covers a single dose per subject.",
      ),
    aucMethod: z
      .enum(AUC_METHODS)
      .default("linear-up-log-down")
      .describe(
        "How areas between samples are computed: the linear trapezoidal rule, or linear while concentrations rise and logarithmic while they fall (PKNCA's default).",
      ),
    blqRule: blqRuleInput,
    lambdaZPoints: z
      .array(
        z
          .object({
            id: z.number().describe("The subject's ID in the Dataset."),
            times: z
              .array(z.number())
              .min(3)
              .refine((times) => new Set(times).size === times.length, {
                error: "Give each λz time once.",
              })
              .describe(
                "Times after the dose (the last dose, at steady state) of the observations to fit λz on, as Tmax is reported; at least 3, each with a concentration above zero.",
              ),
          })
          .strict(),
      )
      .default([])
      .refine((points) => new Set(points.map((p) => p.id)).size === points.length, {
        error: "Give λz points at most once per subject.",
      })
      .describe(
        "Subjects whose terminal phase the user chose by hand. Every other subject uses PKNCA's automatic rule: the fit with the best adjusted R² (within 1e-4, preferring more points) on at least 3 points after Cmax (from Cmax on, after an IV bolus, as in Phoenix WinNonlin).",
      ),
  })
  .strict();

/** An object with one entry per parameter name. */
function parameterRecord<const K extends string, T extends z.ZodType>(
  names: readonly K[],
  schema: T,
) {
  return z.object(Object.fromEntries(names.map((name) => [name, schema])) as Record<K, T>);
}

const fitCriteria = z.object({
  minAdjRSquared: z.number(),
  minSpanRatio: z.number(),
  maxAucPctExtrap: z.number(),
});

/** What every subject's results carry besides the parameters. */
const subjectFields = {
  id: z.number(),
  lambdaZFit: z.object({
    selection: z.enum(["automatic", "user"]),
    points: z.number().int().nullable(),
    /** Times after the dose. */
    firstTime: value,
    lastTime: value,
    adjRSquared: value,
    spanRatio: value,
  }),
  flags: z.array(z.enum(FLAGS)),
  /**
   * For iv-infusion, how long the analysed infusion (the last one, at steady
   * state) ran, in the Dataset's TIME unit; otherwise null. Runs of nca
   * before 0.6.0 lack it.
   */
  infusionDuration: z.number().nullable().default(null),
};

const singleDoseSubject = parameterRecord(SINGLE_DOSE_PARAMETERS, value).extend(subjectFields);
const steadyStateSubject = parameterRecord(STEADY_STATE_PARAMETERS, value).extend(subjectFields);

/** What the pkharness R engine's `nca` method returns, by regimen. */
const engineResult = {
  singleDose: z.object({
    fitCriteria,
    subjects: z.array(singleDoseSubject),
    summary: parameterRecord(SINGLE_DOSE_PARAMETERS, statistics),
  }),
  steadyState: z.object({
    fitCriteria,
    subjects: z.array(steadyStateSubject),
    summary: parameterRecord(STEADY_STATE_PARAMETERS, statistics),
  }),
};

const analysisFields = {
  route: z.enum(DOSE_ROUTES),
  /**
   * For iv-infusion, how long every analysed infusion ran, in the Dataset's
   * TIME unit, when all ran equally long; otherwise null, and each subject's
   * infusionDuration gives its own.
   */
  infusionDuration: z.number().nullable(),
  aucMethod: z.enum(AUC_METHODS),
  /** How records below the limit of quantification were handled. */
  blqRule: recordedBlqRule,
  /** PKNCA's criteria for flagging a poor λz fit. */
  fitCriteria,
};

const output = z.discriminatedUnion("regimen", [
  z.object({
    regimen: z.literal("single-dose"),
    ...analysisFields,
    /** How clearance and volume are named for the route: CL and Vz, or CL/F and Vz/F. */
    labels: z.object({ cl: z.enum(["CL", "CL/F"]), vz: z.enum(["Vz", "Vz/F"]) }),
    units: parameterRecord(SINGLE_DOSE_PARAMETERS, z.string()),
    subjects: z.array(singleDoseSubject),
    /** Statistics across the subjects with a value, flagged or not. */
    summary: parameterRecord(SINGLE_DOSE_PARAMETERS, statistics),
  }),
  z.object({
    regimen: z.literal("steady-state"),
    /** The dosing interval, in the Dataset's TIME unit. */
    tau: z.number(),
    ...analysisFields,
    /** How clearance and volume are named for the route: CLss and Vz, or CLss/F and Vz/F. */
    labels: z.object({ cl: z.enum(["CLss", "CLss/F"]), vz: z.enum(["Vz", "Vz/F"]) }),
    units: parameterRecord(STEADY_STATE_PARAMETERS, z.string()),
    subjects: z.array(steadyStateSubject),
    /** Statistics across the subjects with a value, flagged or not. */
    summary: parameterRecord(STEADY_STATE_PARAMETERS, statistics),
  }),
]);

/** The output of the nca Tool. */
export type NcaOutput = z.output<typeof output>;

/** The nca Tool's output schema, for reading an nca Run back (the report). */
export const ncaOutput: z.ZodType<NcaOutput> = output;

/**
 * The route to analyse with: the one asked for, which must agree with the one
 * recorded at import, else the recorded one, else extravascular.
 */
function routeFor(asked: DoseRoute | undefined, recorded: DoseRoute | null): DoseRoute {
  if (asked !== undefined && recorded !== null && asked !== recorded) {
    throw new Error(
      `The Dataset records the route ${recorded}; run NCA without a route, or re-import the Dataset with the route ${asked}.`,
    );
  }
  return asked ?? recorded ?? "extravascular";
}

/**
 * Each dose record's infusion duration, for R's DUR column (null when the
 * doses are not infusions), after checking that every infusion has one and,
 * at steady state, fits in the dosing interval.
 */
function checkedInfusionDurations(
  dataset: Dataset,
  route: DoseRoute,
  infusionDuration: number | undefined,
  tau: number | undefined,
): readonly (number | null)[] | null {
  const { durations, problems } = infusionDurations(dataset, route, infusionDuration);
  if (problems.length > 0) throw new Error(problems.join(" "));
  if (tau !== undefined && (durations ?? []).some((duration) => (duration ?? 0) > tau)) {
    throw new Error("An infusion cannot run longer than the dosing interval (tau).");
  }
  return durations;
}

/** A subject's results without its recorded infusion duration. */
function withoutInfusionDuration<S extends { infusionDuration: number | null }>(
  subject: S,
): Omit<S, "infusionDuration"> {
  const results: Partial<S> = { ...subject };
  delete results.infusionDuration;
  return results as Omit<S, "infusionDuration">;
}

/** The duration every subject's analysed infusion ran for, if they are all the same; else null. */
function sharedDuration(subjects: readonly { infusionDuration: number | null }[]): number | null {
  const distinct = new Set(subjects.map((subject) => subject.infusionDuration));
  const [only] = distinct;
  return distinct.size === 1 && only !== undefined ? only : null;
}

export const nca = defineTool({
  name: "nca",
  description:
    "Non-compartmental analysis of the Project's Dataset with PKNCA, after a single dose or, given the dosing interval tau, at steady state over each subject's last dose. Routes: extravascular, IV bolus and IV infusion. Single dose, per subject: Cmax, Tmax, AUClast, AUCinf, AUC%extrapolated, terminal half-life, λz, CL and Vz (CL/F and Vz/F after extravascular doses). Steady state, per subject: Cmax, Tmax, Cmin, Ctau, AUCtau, Cavg, fluctuation, swing, half-life, λz, accumulation index, CLss and Vz (CLss/F and Vz/F). Both with units, the λz fit (automatic or user-chosen points, adjusted R², number of points, time span) and flags for poor fits; then n, mean, SD, geometric mean, arithmetic and geometric CV%, median and range across subjects. IV infusions take each dose's duration from the Dataset's DUR column, else one infusionDuration. Records below the limit of quantification (BLQ) are handled by a rule the user names (blqRule), recorded with the results.",
  version: "0.6.0",
  input,
  output,
  async execute(input, { project, r, signal }) {
    const { dataset, fingerprint } = await readProjectDataset(project);
    const columnUnits = datasetUnits(dataset);
    const dose = columnUnits.dose;
    const route = routeFor(input.route, dataset.route);
    const durations = checkedInfusionDurations(dataset, route, input.infusionDuration, input.tau);
    const blqRule = blqRuleFor(input.blqRule, dataset);
    const units = pkParameterUnits(columnUnits);
    const raw = await r.call(
      "nca",
      {
        data: { ...ncaRecords(dataset), ...(durations === null ? {} : { DUR: durations }) },
        route,
        tau: input.tau ?? null,
        aucMethod: input.aucMethod,
        blqRule: blqRule === null ? null : blqHandling(blqRule),
        lambdaZPoints: input.lambdaZPoints,
        units: { dose: dose.symbol, doseBasis: units.doseBasis.symbol },
      },
      signal === undefined ? {} : { signal },
    );
    const result =
      input.tau === undefined
        ? { regimen: "single-dose" as const, ...engineResult.singleDose.parse(raw) }
        : {
            regimen: "steady-state" as const,
            tau: input.tau,
            ...engineResult.steadyState.parse(raw),
          };
    const infusionDuration = sharedDuration(result.subjects);
    const recorded = { route, infusionDuration, aucMethod: input.aucMethod, blqRule };
    const perF = route === "extravascular";
    const vz = perF ? ("Vz/F" as const) : ("Vz" as const);
    const flaggedOf = (subjects: readonly { flags: readonly string[] }[]) =>
      String(subjects.filter((s) => s.flags.length > 0).length);
    const described = [
      infusionDuration === null
        ? route
        : `${route} over ${String(infusionDuration)} ${units.time.symbol}`,
      input.aucMethod,
      ...(blqRule === null ? [] : [`BLQ ${blqRule.name}`]),
    ].join(", ");

    if (result.regimen === "single-dose") {
      return {
        output: {
          regimen: "single-dose" as const,
          ...recorded,
          fitCriteria: result.fitCriteria,
          labels: { cl: perF ? ("CL/F" as const) : ("CL" as const), vz },
          units: {
            cmax: units.concentration.symbol,
            tmax: units.time.symbol,
            auclast: units.auc.symbol,
            aucinf: units.auc.symbol,
            aucPctExtrap: units.percent.symbol,
            halfLife: units.time.symbol,
            lambdaZ: units.rateConstant.symbol,
            cl: units.clearance.symbol,
            vz: units.volume.symbol,
          },
          subjects: result.subjects,
          summary: result.summary,
        },
        summary: `Single-dose NCA (${described}) for ${String(result.subjects.length)} subjects, ${flaggedOf(result.subjects)} flagged`,
        datasetFingerprint: fingerprint,
      };
    }
    return {
      output: {
        regimen: "steady-state" as const,
        tau: result.tau,
        ...recorded,
        fitCriteria: result.fitCriteria,
        labels: { cl: perF ? ("CLss/F" as const) : ("CLss" as const), vz },
        units: {
          cmax: units.concentration.symbol,
          tmax: units.time.symbol,
          cmin: units.concentration.symbol,
          ctau: units.concentration.symbol,
          auctau: units.auc.symbol,
          cavg: units.concentration.symbol,
          fluctuation: units.percent.symbol,
          swing: units.percent.symbol,
          halfLife: units.time.symbol,
          lambdaZ: units.rateConstant.symbol,
          accumulationIndex: units.ratio.symbol,
          cl: units.clearance.symbol,
          vz: units.volume.symbol,
        },
        subjects: result.subjects,
        summary: result.summary,
      },
      summary: `Steady-state NCA (tau ${String(result.tau)} ${units.time.symbol}, ${described}) for ${String(result.subjects.length)} subjects, ${flaggedOf(result.subjects)} flagged`,
      datasetFingerprint: fingerprint,
    };
  },
  // Per-subject results under the Dataset's pseudonymous IDs (ADR-0002). A
  // subject's infusion duration is a recorded value, not a result, so the
  // Agent sees only the Run-wide one.
  agentView: (result) => ({ ...result, subjects: result.subjects.map(withoutInfusionDuration) }),
});
