import { z } from "zod";
import {
  DOSE_ROUTES,
  summarizeDataset,
  type Dataset,
  type DoseRoute,
} from "../../dataset/index.ts";
import { pkParameterUnits } from "../../units/index.ts";
import { defineTool } from "../../tool/index.ts";
import { readProjectDataset } from "./project-dataset.ts";

/** The Dataset columns NCA sends to R. */
const NCA_COLUMNS = ["ID", "TIME", "DV", "AMT", "EVID", "MDV"] as const;

const AUC_METHODS = ["linear", "linear-up-log-down"] as const;
const FLAGS = [
  "lambda-z-not-estimated",
  "adj-r-squared-low",
  "span-ratio-short",
  "auc-extrapolation-high",
] as const;

const input = z
  .object({
    route: z
      .enum(DOSE_ROUTES)
      .optional()
      .describe(
        "How the dose was given. iv-bolus back-extrapolates C0 and reports CL and Vz; extravascular (oral and other absorption routes) assumes no drug at the dose time and reports CL/F and Vz/F. Default: the route recorded with the Dataset at import, else extravascular. Must match the recorded route, if there is one.",
      ),
    aucMethod: z
      .enum(AUC_METHODS)
      .default("linear-up-log-down")
      .describe(
        "How areas between samples are computed: the linear trapezoidal rule, or linear while concentrations rise and logarithmic while they fall (PKNCA's default).",
      ),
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
                "Times after the dose of the observations to fit λz on, as Tmax is reported; at least 3, each with a concentration above zero.",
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

const value = z.number().nullable();

const statistics = z.object({
  n: z.number().int(),
  mean: value,
  sd: value,
  geometricMean: value,
  /** Arithmetic CV%: 100 · SD / mean. */
  cv: value,
  /** Geometric CV%: 100 · √(e^(SD of ln values)² − 1). */
  geometricCv: value,
  median: value,
  min: value,
  max: value,
});

const parameterRecord = <T extends z.ZodType>(schema: T) =>
  z.object({
    cmax: schema,
    tmax: schema,
    auclast: schema,
    aucinf: schema,
    aucPctExtrap: schema,
    halfLife: schema,
    lambdaZ: schema,
    cl: schema,
    vz: schema,
  });

const fitCriteria = z.object({
  minAdjRSquared: z.number(),
  minSpanRatio: z.number(),
  maxAucPctExtrap: z.number(),
});

const subject = parameterRecord(value).extend({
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
});

/** What the pkharness R engine's `nca` method returns. */
const engineResult = z.object({
  fitCriteria,
  subjects: z.array(subject),
  summary: parameterRecord(statistics),
});

const output = z.object({
  route: z.enum(DOSE_ROUTES),
  aucMethod: z.enum(AUC_METHODS),
  /** How clearance and volume are named for the route: CL and Vz, or CL/F and Vz/F. */
  labels: z.object({ cl: z.enum(["CL", "CL/F"]), vz: z.enum(["Vz", "Vz/F"]) }),
  units: parameterRecord(z.string()),
  /** PKNCA's criteria for flagging a poor λz fit. */
  fitCriteria,
  subjects: z.array(subject),
  /** Statistics across the subjects with a value, flagged or not. */
  summary: parameterRecord(statistics),
});

/** The output of the nca Tool. */
export type NcaOutput = z.output<typeof output>;

/** The route to analyse with: the one asked for, which must agree with the one recorded at import. */
function routeFor(asked: DoseRoute | undefined, recorded: DoseRoute | null): DoseRoute {
  if (asked !== undefined && recorded !== null && asked !== recorded) {
    throw new Error(
      `The Dataset records the route ${recorded}; run NCA without a route, or re-import the Dataset with the route ${asked}.`,
    );
  }
  return asked ?? recorded ?? "extravascular";
}

/**
 * Records below the limit of quantification are stored as concentration 0,
 * which PKNCA would handle by its own default. Until NCA lets the user choose
 * a named BLQ rule and records it in the Run (issue #6), it refuses them
 * rather than apply a rule nobody chose.
 */
function refuseBlq(dataset: Dataset): void {
  const { blq } = summarizeDataset(dataset);
  if (blq > 0) {
    throw new Error(
      `The Dataset has ${String(blq)} ${blq === 1 ? "record" : "records"} below the limit of quantification, and NCA cannot yet handle them by a named BLQ rule. Import the Dataset without them to run NCA now.`,
    );
  }
}

export const nca = defineTool({
  name: "nca",
  description:
    "Single-dose non-compartmental analysis of the Project's Dataset with PKNCA. Per subject: Cmax, Tmax, AUClast, AUCinf, AUC%extrapolated, terminal half-life, λz, CL and Vz (CL/F and Vz/F after extravascular doses), with units, the λz fit (automatic or user-chosen points, adjusted R², number of points, time span) and flags for poor fits; then n, mean, SD, geometric mean, arithmetic and geometric CV%, median and range across subjects.",
  version: "0.3.0",
  input,
  output,
  async execute(input, { project, r, signal }) {
    const { dataset, fingerprint } = await readProjectDataset(project);
    const route = routeFor(input.route, dataset.route);
    refuseBlq(dataset);
    const unitOf = (name: string) => {
      const unit = dataset.columns.find((column) => column.name === name)?.unit;
      if (unit === undefined || unit === null)
        throw new Error(`The Dataset's ${name} column has no unit.`);
      return unit;
    };
    const dose = unitOf("AMT");
    const units = pkParameterUnits({ time: unitOf("TIME"), concentration: unitOf("DV"), dose });
    const data = Object.fromEntries(NCA_COLUMNS.map((name) => [name, dataset.values[name] ?? []]));
    const result = engineResult.parse(
      await r.call(
        "nca",
        {
          data,
          route,
          aucMethod: input.aucMethod,
          lambdaZPoints: input.lambdaZPoints,
          units: { dose: dose.symbol, doseBasis: units.doseBasis.symbol },
        },
        signal === undefined ? {} : { signal },
      ),
    );
    const extravascular = route === "extravascular";
    const flagged = result.subjects.filter((s) => s.flags.length > 0).length;
    return {
      output: {
        route,
        aucMethod: input.aucMethod,
        labels: extravascular ? { cl: "CL/F", vz: "Vz/F" } : { cl: "CL", vz: "Vz" },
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
        fitCriteria: result.fitCriteria,
        subjects: result.subjects,
        summary: result.summary,
      },
      summary: `Single-dose NCA (${route}, ${input.aucMethod}) for ${String(result.subjects.length)} subjects, ${String(flagged)} flagged`,
      datasetFingerprint: fingerprint,
    };
  },
  // Per-subject results under the Dataset's pseudonymous IDs (ADR-0002).
  agentView: (result) => result,
});
