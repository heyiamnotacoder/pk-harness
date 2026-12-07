/**
 * The diagnose-model Tool (M3-2, D34): diagnoses a fitted Model. R rebuilds
 * the data the Model was fitted to, evaluates the Model's code (the fit's
 * model.R) at its final estimates, adds CWRES and NPDE, simulates a VPC with
 * a recorded seed, and returns the Diagnostic Summary and the plots. The
 * summary holds aggregates only (ADR-0002) and is what the Agent sees; the
 * plots are the Run's own files, SVG for the user and PNG for the Agent where
 * the Dataset Origin allows it (agentImages; the harness decides).
 */
import { z } from "zod";
import {
  describeModel,
  findFittedModel,
  formatModelReference,
  modelReference,
  parseModelReference,
  type ModelInRun,
  type ModelSpecification,
} from "../../model/index.ts";
import type { ProjectReader, RunFile } from "../../project/index.ts";
import { defineTool } from "../../tool/index.ts";
import { DEFAULT_SEED, fitRecords, fitUnits, modelRequest } from "./fit-request.ts";
import { readProjectDataset } from "./project-dataset.ts";

/**
 * The plots whose PNG the Agent may be shown (agentImages), where the Dataset
 * Origin allows it: the goodness-of-fit plots and the first page of
 * individual fits. R rasterises only these.
 */
const AGENT_PLOTS = [
  "observed-vs-predicted",
  "residuals",
  "random-effects",
  "vpc",
  "individual-fits-01",
] as const;

const vpcOptions = z
  .object({
    simulations: z
      .number()
      .int()
      .min(20)
      .max(5000)
      .default(500)
      .describe("How many times the Model is simulated, for the VPC and for NPDE. Default: 500."),
    seed: z
      .number()
      .int()
      .min(-(2 ** 31) + 1)
      .max(2 ** 31 - 1)
      .default(DEFAULT_SEED)
      .describe(`The simulations' random seed. Default: ${String(DEFAULT_SEED)}.`),
    bins: z
      .number()
      .int()
      .min(2)
      .max(20)
      .optional()
      .describe(
        "How many time bins of about equal counts. Default: one bin per sampling time when there are at most 12, else 8.",
      ),
    breaks: z
      .array(z.number().nonnegative())
      .min(1)
      .optional()
      .describe("Time bin boundaries, in TIME's unit, in place of bins."),
  })
  .strict()
  .refine((value) => value.bins === undefined || value.breaks === undefined, {
    path: ["breaks"],
    error: "Give bins or breaks, not both.",
  });

const input = z
  .object({
    model: modelReference.describe(
      "The Model to diagnose, as a Model reference: a fitting Run's id such as 0007, or 0012/two-cmt for a Candidate Model.",
    ),
    vpc: vpcOptions
      .prefault({})
      .describe("The simulations behind the VPC and NPDE, and the VPC's time bins."),
    timeLimitMinutes: z
      .number()
      .positive()
      .max(24 * 60)
      .default(30)
      .describe("Stop the diagnosis if it runs longer than this. Default: 30 minutes."),
  })
  .strict();

const optionalNumber = z.number().nullable();
const count = z.number().int();

/** A bin of observations: its range and how many observations fall in it. */
const bin = { lower: z.number(), upper: z.number(), observations: count };

/** CWRES against time or the population prediction, in bins given by `bin`. */
const residualTrend = <Bin extends z.ZodRawShape>(binShape: Bin) =>
  z.object({
    /** Slope of a straight line through CWRES, per unit of time or concentration. */
    slope: optionalNumber,
    slopePValue: optionalNumber,
    /** One-way analysis of variance of CWRES across the bins: also finds trends that are not straight. */
    binsPValue: optionalNumber,
    bins: z.array(z.object({ ...binShape, mean: z.number() })),
  });

/** Median and median absolute value of 100 × (prediction − observation) / observation, in %. */
const predictionError = z.object({ bias: z.number(), precision: z.number() }).nullable();

/**
 * The Diagnostic Summary (D34): aggregates of a fitted Model's residuals,
 * NPDE, shrinkage, prediction errors and VPC, computed in R. It judges
 * nothing: the Playbook says how to read it. It holds no record's value.
 */
export const diagnosticSummary = z.object({
  counts: z.object({
    subjects: count,
    /** Observations above the LLOQ: the residuals, NPDE and prediction errors are theirs. */
    observations: count,
    /** Records censored at the LLOQ: left out of the residuals, NPDE and prediction errors, kept at the LLOQ in the VPC. */
    censored: count,
  }),
  residuals: z
    .object({
      observations: count,
      mean: z.number(),
      sd: z.number(),
      /** Share of CWRES beyond ±2. */
      beyond2: z.number(),
      /** In the VPC's time bins. */
      time: residualTrend(bin),
      /**
       * In up to 6 bins of about equal counts (at least 5 observations each) of the population prediction, lowest
       * first, without their ranges: the outer ones would be records' predictions.
       */
      prediction: residualTrend({ observations: count }),
    })
    .nullable(),
  npde: z
    .object({
      observations: count,
      mean: z.number(),
      variance: z.number(),
      /** t-test of mean 0. */
      meanPValue: z.number(),
      /** Two-sided chi-squared test of variance 1. */
      variancePValue: z.number(),
      /** Shapiro–Wilk test of normality. */
      normalityPValue: z.number(),
      /** Three times the smallest of the three, capped at 1 (Bonferroni). */
      globalPValue: z.number(),
    })
    .nullable(),
  /** SD-based shrinkage, in %: of each parameter's η, and of ε (from IWRES). */
  shrinkage: z.object({
    eta: z.array(z.object({ parameter: z.string(), shrinkage: z.number() })),
    epsilon: optionalNumber,
  }),
  predictionError: z.object({ population: predictionError, individual: predictionError }),
  vpc: z.object({
    simulations: count,
    seed: count,
    /** Width of the prediction interval of the simulated observations, in % (5th to 95th percentile). */
    predictionInterval: z.number(),
    /** Width of each simulated percentile's confidence interval, in %. */
    confidenceInterval: z.number(),
    /**
     * True when the fit censored records: censored observations then count at
     * the LLOQ, and simulated observations below it are censored there too.
     */
    censoredAtLloq: z.boolean(),
    /** Share of all observations outside their bin's prediction interval. */
    outside: optionalNumber,
    /** Each bin holds at least 5 observations: sparser bins are merged with a neighbour. */
    bins: z.array(
      z.object({
        ...bin,
        outside: z.number(),
        /** Shares below the LLOQ of the observations and of the simulated observations; null when nothing was censored. */
        belowLloq: z.object({ observed: z.number(), simulated: z.number() }).nullable(),
        /** Whether each observed percentile (5th, 50th, 95th) lies within its simulated confidence interval. */
        percentiles: z.array(
          z.object({ percentile: z.number(), withinConfidenceInterval: z.boolean() }),
        ),
      }),
    ),
  }),
});

export type DiagnosticSummary = z.output<typeof diagnosticSummary>;

const enginePlot = z.object({
  name: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string(),
  svg: z.string(),
  /** Base64 PNG, for the plots the Agent may be shown; null without a rasteriser. */
  png: z.string().nullable(),
});

const engineResult = z.object({ summary: diagnosticSummary, plots: z.array(enginePlot) });

export const diagnoseModelOutput = z.object({
  /** The Model diagnosed, as a Model reference. */
  model: modelReference,
  /** The Model in words. */
  description: z.string(),
  /** Units of the trends' slopes and the bins' ranges. */
  units: z.object({ time: z.string(), concentration: z.string() }),
  summary: diagnosticSummary,
  /** The plots, as the Run's own files: SVG for people, PNG when R could rasterise it. */
  plots: z.array(z.object({ title: z.string(), svg: z.string(), png: z.string().nullable() })),
});

/** The output of the diagnose-model Tool. */
export type DiagnoseModelOutput = z.output<typeof diagnoseModelOutput>;

/** A fitted Model with what rebuilding it needs. */
interface DiagnosableModel {
  readonly model: ModelInRun;
  readonly specification: ModelSpecification;
  /** Project-relative path of the Model's code with its final estimates. */
  readonly code: string;
}

/** The fitted Model a reference names, or why it cannot be diagnosed. */
async function modelToDiagnose(
  project: ProjectReader,
  reference: string,
): Promise<DiagnosableModel> {
  const parsed = parseModelReference(reference);
  const model = findFittedModel(await project.readRun(parsed.run), parsed);
  if (model.specification === null) {
    throw new Error(
      `Model ${reference} is a Custom Model: pk-harness cannot diagnose Custom Models yet.`,
    );
  }
  if (model.files.model === null) {
    throw new Error(
      `Run ${parsed.run} did not keep Model ${reference}'s code, so it cannot be rebuilt.`,
    );
  }
  return { model, specification: model.specification, code: model.files.model };
}

function decodeBase64(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "base64"));
}

/** A share as a percentage for the Run's summary line. */
const percent = (share: number | null) => (share === null ? "–" : `${(100 * share).toFixed(1)}%`);

export const diagnoseModel = defineTool({
  name: "diagnose-model",
  description:
    "Diagnose a fitted Model (from fit-model or one Candidate Model of fit-models): evaluates it at its final estimates on the Dataset it was fitted to and simulates it with a recorded seed. Returns the Diagnostic Summary: CWRES mean, SD, share beyond ±2 and trends against time and population prediction (slope and binned means with p-values), NPDE tests (mean, variance, normality, global), η and ε shrinkage, bias and precision of population and individual predictions, and VPC coverage per time bin (share outside the 90% prediction interval; whether the observed 5th, 50th and 95th percentiles lie within their simulated 95% confidence intervals). Draws observed-vs-predicted, CWRES, individual-fit, random-effect and VPC plots for the user. The summary judges nothing: read it with the model-building Playbook.",
  version: "0.1.0",
  input,
  output: diagnoseModelOutput,
  async execute(input, { project, r, signal }) {
    const { model, specification, code } = await modelToDiagnose(project, input.model);
    const { dataset, fingerprint } = await readProjectDataset(project);
    if (fingerprint !== model.fittedModel.datasetFingerprint) {
      throw new Error(
        `The Project's Dataset has changed since Model ${input.model} was fitted, so the Model cannot be diagnosed against the data it was fitted to. Fit it again to the current Dataset first.`,
      );
    }
    const request = modelRequest(dataset, specification);
    const units = fitUnits(dataset);
    const raw = await r.call(
      "diagnose_model",
      {
        data: fitRecords(dataset, [request]),
        ...request,
        units,
        blq: model.fittedModel.blq,
        modelCode: await project.readText(code),
        vpc: {
          simulations: input.vpc.simulations,
          seed: input.vpc.seed,
          bins: input.vpc.bins ?? null,
          breaks: input.vpc.breaks ?? [],
        },
        rasterise: AGENT_PLOTS,
      },
      { timeoutMs: input.timeLimitMinutes * 60_000, ...(signal === undefined ? {} : { signal }) },
    );
    const result = engineResult.parse(raw);
    const runFiles: RunFile[] = result.plots.flatMap((plot) => [
      { name: `${plot.name}.svg`, content: `${plot.svg}\n` },
      ...(plot.png === null ? [] : [{ name: `${plot.name}.png`, content: decodeBase64(plot.png) }]),
    ]);
    const { summary } = result;
    const npde =
      summary.npde === null
        ? "no NPDE"
        : `NPDE global p ${summary.npde.globalPValue.toPrecision(2)}`;
    return {
      output: {
        model: formatModelReference(model.reference),
        description: describeModel(specification),
        units: { time: units.time, concentration: units.concentration },
        summary,
        plots: result.plots.map((plot) => ({
          title: plot.title,
          svg: `${plot.name}.svg`,
          png: plot.png === null ? null : `${plot.name}.png`,
        })),
      },
      summary: `Diagnosis of Model ${input.model}: ${percent(summary.residuals?.beyond2 ?? null)} of CWRES beyond ±2, ${npde}, ${percent(summary.vpc.outside)} outside the VPC's 90% interval`,
      datasetFingerprint: fingerprint,
      runFiles,
    };
  },
  // The Diagnostic Summary is aggregates only (ADR-0002). The plots' files are
  // the user's; their PNGs reach the Agent only through agentImages.
  agentView: ({ model, description, units, summary }) => ({ model, description, units, summary }),
  agentImages: (result) =>
    result.plots.flatMap((plot) =>
      plot.png !== null && AGENT_PLOTS.some((name) => plot.png === `${name}.png`) ? [plot.png] : [],
    ),
});
