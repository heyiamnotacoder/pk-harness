/**
 * What the fitting Tools share (fit-model, fit-custom-model): how a Model is
 * fitted (estimation, seed, BLQ handling, basedOn, time limit), the checks
 * only the Dataset's records show, the records and units R fits with, the
 * parts of R's answer every fit has, and the Run's own files.
 */
import { z } from "zod";
import { datasetUnits, type Dataset } from "../../dataset/index.ts";
import {
  BLQ_HANDLING,
  ESTIMATION_METHODS,
  modelReference,
  type BlqHandling,
  type EstimationMethod,
} from "../../model/index.ts";
import type { RunFile } from "../../project/index.ts";
import { pkParameterUnits, type PkParameterUnits } from "../../units/index.ts";

/** SAEM's seed when the input gives none, recorded with the fit. */
const DEFAULT_SEED = 1;

/** The input fields that say how a Model is fitted, beside the Model itself. */
export const fittingSettings = {
  estimation: z
    .enum(ESTIMATION_METHODS)
    .default("focei")
    .describe("focei (default) or saem, which is seeded so that a fit repeats exactly."),
  seed: z
    .number()
    .int()
    .optional()
    .describe(`SAEM's random seed. Default: ${String(DEFAULT_SEED)}. Only with saem.`),
  blq: z
    .enum(BLQ_HANDLING)
    .optional()
    .describe(
      "How records below the limit of quantification enter the fit: drop them (M1) or censor them at the LLOQ in the likelihood (M3). Required when the Dataset has BLQ records.",
    ),
  basedOn: modelReference
    .optional()
    .describe("The Model this one was derived from, as a Model reference such as 0007."),
  timeLimitMinutes: z
    .number()
    .positive()
    .max(24 * 60)
    .default(60)
    .describe("Stop the fit if it runs longer than this. Default: 60 minutes."),
};

/** A fitting Tool's input, refined so that a seed comes only with SAEM. */
export function withSeedRule<
  T extends z.ZodType<{ estimation: EstimationMethod; seed?: number | undefined }>,
>(schema: T) {
  return schema.refine((value) => value.seed === undefined || value.estimation === "saem", {
    path: ["seed"],
    error: "A seed applies to saem only.",
  });
}

/** The estimation R is asked for, with the seed SAEM uses. */
export function estimationOf(input: { estimation: EstimationMethod; seed?: number | undefined }) {
  return {
    method: input.estimation,
    seed: input.estimation === "saem" ? (input.seed ?? DEFAULT_SEED) : null,
  };
}

/** Subjects with observations but no value of the column on any record. */
function subjectsWithout(dataset: Dataset, column: string): number {
  const ids = dataset.values.ID ?? [];
  const evid = dataset.values.EVID ?? [];
  const values = dataset.values[column] ?? [];
  const observed = new Set<number | null>();
  const known = new Set<number | null>();
  ids.forEach((id, i) => {
    if ((evid[i] ?? 0) === 0) observed.add(id);
    if ((values[i] ?? null) !== null) known.add(id);
  });
  return [...observed].filter((id) => !known.has(id)).length;
}

/**
 * Problems that only the Dataset's records show: covariates the Model uses
 * missing for some subjects, BLQ records without a way to handle them, and
 * infusions.
 */
export function recordProblems(
  dataset: Dataset,
  columns: readonly string[],
  blq: BlqHandling | undefined,
): string[] {
  const problems: string[] = [];
  for (const column of columns) {
    const missing = subjectsWithout(dataset, column);
    if (missing > 0) {
      problems.push(
        `${column} has no value for ${String(missing)} ${missing === 1 ? "subject" : "subjects"} with observations: fill them in and import the Dataset again, or leave the effect out.`,
      );
    }
  }
  const flags = dataset.values.BLQ ?? [];
  const below = flags.filter((flag) => flag === 1).length;
  if (below > 0 && blq === undefined) {
    problems.push(
      `The Dataset has ${String(below)} BLQ records: say how the fit handles them with blq, drop or censored.`,
    );
  }
  if (blq === "censored") {
    const lloq = dataset.values.LLOQ ?? [];
    const unknown = flags.filter((flag, i) => flag === 1 && (lloq[i] ?? null) === null).length;
    if (unknown > 0) {
      problems.push(
        `${String(unknown)} BLQ records have no LLOQ to censor them at: import the Dataset again giving the LLOQ, or drop them.`,
      );
    }
  }
  if (dataset.route === "iv-infusion") {
    problems.push(
      "pk-harness cannot fit infusions yet: a fit needs each infusion's duration, which a Dataset does not hold yet.",
    );
  }
  return problems;
}

/** How BLQ records were handled, for the FittedModel: null when the Dataset has none. */
export function blqHandled(dataset: Dataset, blq: BlqHandling | undefined): BlqHandling | null {
  return (dataset.values.BLQ ?? []).some((flag) => flag === 1) ? (blq ?? null) : null;
}

/** The records R fits: the standard columns it reads and the covariates the Model uses. */
export function fitRecords(dataset: Dataset, columns: readonly string[]) {
  const names = ["ID", "TIME", "DV", "AMT", "EVID", "MDV", "BLQ", "LLOQ", ...columns];
  return Object.fromEntries(
    names
      .filter((name) => dataset.values[name] !== undefined)
      .map((name) => [name, dataset.values[name]]),
  );
}

/** The Dataset's units as R reads them, and the units a Model is fitted in. */
export function fittingUnits(dataset: Dataset): {
  derived: PkParameterUnits;
  /** For R: TIME, DV and AMT units, and the dose basis doses are converted to. */
  r: { time: string; concentration: string; dose: string; doseBasis: string };
  /** For the output: time, concentration and the amount (dose basis) the Model is in. */
  model: { time: string; concentration: string; amount: string };
} {
  const units = datasetUnits(dataset);
  const derived = pkParameterUnits(units);
  return {
    derived,
    r: {
      time: units.time.symbol,
      concentration: units.concentration.symbol,
      dose: units.dose.symbol,
      doseBasis: derived.doseBasis.symbol,
    },
    model: {
      time: units.time.symbol,
      concentration: units.concentration.symbol,
      amount: derived.doseBasis.symbol,
    },
  };
}

/** A number the fit may not give, such as an SE when the covariance step failed. */
export const optionalNumber = z.number().nullable();

/** What R answers for every fit, whatever its Model. */
export const fitSummary = z.object({
  objectiveFunction: optionalNumber,
  aic: optionalNumber,
  bic: optionalNumber,
  estimatedParameters: z.number().int(),
  convergence: z.object({
    covarianceStep: z.enum(["succeeded", "failed"]),
    conditionNumber: optionalNumber,
    warnings: z.array(z.string()),
  }),
  counts: z.object({
    subjects: z.number().int(),
    observations: z.number().int(),
    censored: z.number().int(),
    dropped: z.number().int(),
  }),
  modelCode: z.string(),
  predictions: z.string(),
  covariance: z.string().nullable(),
});

export type FitSummary = z.output<typeof fitSummary>;

/** The Run's own files: the fitted Model as code, its covariance matrix and the predictions. */
export function fitFiles(result: FitSummary): RunFile[] {
  return [
    { name: "model.R", content: `${result.modelCode}\n` },
    ...(result.covariance === null ? [] : [{ name: "covariance.csv", content: result.covariance }]),
    { name: "predictions.csv", content: result.predictions },
  ];
}

/** The Run summary of a fit. */
export function fitRunSummary(method: EstimationMethod, model: string, result: FitSummary): string {
  const ofv =
    result.objectiveFunction === null ? "no OFV" : `OFV ${result.objectiveFunction.toFixed(2)}`;
  const name = method === "saem" ? "SAEM" : "FOCEi";
  return `${name} fit of a ${model} to ${String(result.counts.subjects)} subjects: ${ofv}`;
}
