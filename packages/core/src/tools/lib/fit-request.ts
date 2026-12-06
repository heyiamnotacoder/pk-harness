/**
 * What R fits, built the same way for every Tool that fits or rebuilds a
 * Model Specification (fit-model, fit-models, diagnose-model): the checks
 * that only the Dataset's records can answer, the records R reads, and each
 * Model's request: its Specification, the parameters its structure needs,
 * the covariate columns it uses (renamed cov1, cov2, ... in R) and the units
 * its parameters are fitted and reported in.
 */
import { covariateColumns, datasetUnits, type Dataset } from "../../dataset/index.ts";
import { z } from "zod";
import {
  BLQ_HANDLING,
  checkAgainstDataset,
  ESTIMATION_METHODS,
  modelReference,
  modelParameters,
  modelUnits,
  type BlqHandling,
  type EstimationMethod,
  type ModelParameter,
  type ModelSpecification,
} from "../../model/index.ts";
import { pkParameterUnits } from "../../units/index.ts";

/** SAEM's seed when the input gives none, recorded with the fit. */
export const DEFAULT_SEED = 1;

/**
 * How Models are fitted, given beside them in a fitting Tool's input: for
 * fit-model's one Model, and shared by every Candidate Model of fit-models.
 */
export const fitSettings = {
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
  infusionDuration: z
    .number()
    .positive()
    .optional()
    .describe(
      "Every infusion's duration, in the Dataset's TIME unit. Only for an iv-infusion Dataset without a DUR column, which gives each infusion's own.",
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

/** A fitting Tool's input schema, holding `fitSettings`, with a seed kept to SAEM. */
export function withSeedOnlyForSaem<
  T extends z.ZodType<{ seed?: number | undefined; estimation: string }>,
>(schema: T) {
  return schema.refine((value) => value.seed === undefined || value.estimation === "saem", {
    path: ["seed"],
    error: "A seed applies to saem only.",
  });
}

/** How R fits a Model: the estimation method and SAEM's seed (null for FOCEi). */
export interface FitEstimation {
  readonly method: EstimationMethod;
  readonly seed: number | null;
}

/** The estimation an input asks for, with SAEM's default seed filled in. */
export function fitEstimation(method: EstimationMethod, seed: number | undefined): FitEstimation {
  return { method, seed: method === "saem" ? (seed ?? DEFAULT_SEED) : null };
}

/** A fitting Tool's input settings (`fitSettings`), once parsed. */
export interface FitSettings {
  readonly estimation: EstimationMethod;
  readonly seed?: number | undefined;
  readonly blq?: BlqHandling | undefined;
  readonly infusionDuration?: number | undefined;
  readonly basedOn?: string | undefined;
  readonly timeLimitMinutes: number;
}

/** How Models were fitted, which each FittedModel summary records. */
export interface FitContext {
  readonly basedOn: string | null;
  readonly datasetFingerprint: string;
  readonly estimation: FitEstimation;
  /** How BLQ records were handled; null when the Dataset has none. */
  readonly blq: BlqHandling | null;
  readonly units: FitUnits;
}

export function fitContext(
  dataset: Dataset,
  fingerprint: string,
  settings: FitSettings,
): FitContext {
  return {
    basedOn: settings.basedOn ?? null,
    datasetFingerprint: fingerprint,
    estimation: fitEstimation(settings.estimation, settings.seed),
    blq: hasBlqRecords(dataset) ? (settings.blq ?? null) : null,
    units: fitUnits(dataset),
  };
}

/** What R's fitting methods take besides the Models: the records and how to fit them. */
export function fitParams(
  dataset: Dataset,
  context: FitContext,
  settings: FitSettings,
  models: readonly ModelRequest[],
) {
  return {
    data: fitRecords(dataset, models, settings.infusionDuration),
    units: context.units,
    blq: settings.blq ?? null,
    estimation: context.estimation,
  };
}

/** The R call's time limit, and its cancellation. */
export function fitCallOptions(settings: FitSettings, signal: AbortSignal | undefined) {
  return {
    timeoutMs: settings.timeLimitMinutes * 60_000,
    ...(signal === undefined ? {} : { signal }),
  };
}

/** The estimation method as people write it. */
export function estimationName(method: EstimationMethod): string {
  return method === "saem" ? "SAEM" : "FOCEi";
}

/** Why a Model cannot be fitted, as an error under a heading. */
export function cannotFit(heading: string, problems: readonly string[]): Error {
  return new Error([heading, ...problems.map((p) => `- ${p}`)].join("\n"));
}

/** The Dataset's units as R's fitting code reads them. */
export interface FitUnits {
  readonly time: string;
  readonly concentration: string;
  readonly dose: string;
  /** The basis amounts are fitted in: the dose unit, or the molar or mass unit concentrations use. */
  readonly doseBasis: string;
}

export function fitUnits(dataset: Dataset): FitUnits {
  const units = datasetUnits(dataset);
  return {
    time: units.time.symbol,
    concentration: units.concentration.symbol,
    dose: units.dose.symbol,
    doseBasis: pkParameterUnits(units).doseBasis.symbol,
  };
}

/** One Model as R's fitting code takes it. */
export interface ModelRequest {
  readonly specification: ModelSpecification;
  readonly parameters: readonly ModelParameter[];
  /** The Dataset columns the covariate effects use, in order: cov1, cov2, ... in R. */
  readonly covariateColumns: readonly string[];
  /** Each parameter's unit in the Model. */
  readonly modelUnits: Readonly<Partial<Record<ModelParameter, string>>>;
  /** Each parameter's unit in the output: the unit its initial value was given in, else the Model's. */
  readonly reportUnits: Readonly<Partial<Record<ModelParameter, string>>>;
}

export function modelRequest(dataset: Dataset, spec: ModelSpecification): ModelRequest {
  const parameters = modelParameters(spec.structure);
  const inModel = modelUnits(pkParameterUnits(datasetUnits(dataset)));
  const perParameter = (unitOf: (name: ModelParameter) => string) =>
    Object.fromEntries(parameters.map((name) => [name, unitOf(name)]));
  return {
    specification: spec,
    parameters,
    covariateColumns: usedColumns(spec),
    modelUnits: perParameter((name) => inModel[name]),
    reportUnits: perParameter((name) => spec.parameters[name]?.initial?.unit ?? inModel[name]),
  };
}

/** The columns a Model's effects use, in the order they first appear. */
function usedColumns(spec: ModelSpecification): string[] {
  return [...new Set((spec.covariates ?? []).map((effect) => effect.column))];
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
 * Each dose record's infusion duration, for R, and what stops it being
 * known. An iv-infusion Dataset's durations come from its DUR column or, when
 * it has none, from infusionDuration; never from both. Other Datasets have
 * no infusions, so null.
 */
function infusionDurations(
  dataset: Dataset,
  infusionDuration: number | undefined,
): { durations: readonly (number | null)[] | null; problems: string[] } {
  const evid = dataset.values.EVID ?? [];
  const durations = dataset.values.DUR;
  const onDoses = (durations ?? []).filter((d, i) => evid[i] === 1);
  if (dataset.route !== "iv-infusion") {
    const problems = [
      ...(infusionDuration === undefined
        ? []
        : ["infusionDuration applies to an iv-infusion Dataset only."]),
      ...(onDoses.some((d) => (d ?? 0) > 0)
        ? [
            `The Dataset's DUR column gives infusion durations, but its doses are recorded as ${dataset.route ?? "having no route"}: import it again with the iv-infusion route, or without DUR.`,
          ]
        : []),
    ];
    return { durations: null, problems };
  }
  if (durations === undefined) {
    if (infusionDuration === undefined) {
      return {
        durations: null,
        problems: [
          `An iv-infusion Dataset without a DUR column needs infusionDuration: each infusion's duration, in ${datasetUnits(dataset).time.symbol}.`,
        ],
      };
    }
    return { durations: evid.map((e) => (e === 1 ? infusionDuration : null)), problems: [] };
  }
  if (infusionDuration !== undefined) {
    return {
      durations: null,
      problems: ["The Dataset gives each infusion's duration in DUR: leave infusionDuration out."],
    };
  }
  const unknown = onDoses.filter((d) => (d ?? 0) <= 0).length;
  if (unknown === 0) return { durations, problems: [] };
  return {
    durations: null,
    problems: [
      `${String(unknown)} dose ${unknown === 1 ? "record has" : "records have"} no DUR above 0, so how long the infusion ran is unknown: give it in the file's DUR column and import the Dataset again.`,
    ],
  };
}

/** How a fit treats the Dataset's records, from the fitting Tool's input. */
export interface RecordSettings {
  /** How BLQ records enter the fit; required when the Dataset has them. */
  readonly blq?: BlqHandling | undefined;
  /** Every infusion's duration, for an iv-infusion Dataset without a DUR column. */
  readonly infusionDuration?: number | undefined;
}

/** Problems that only the Dataset's records show: missing covariates, BLQ records, infusions. */
function recordProblems(
  dataset: Dataset,
  columns: readonly string[],
  { blq, infusionDuration }: RecordSettings,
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
  problems.push(...infusionDurations(dataset, infusionDuration).problems);
  return problems;
}

/**
 * Why the Specification cannot be fitted to the Dataset, as sentences for
 * the user and the Agent; empty when it can. The Specification is checked
 * first, and the records only once it passes.
 */
export function fitProblems(
  dataset: Dataset,
  spec: ModelSpecification,
  settings: RecordSettings,
): string[] {
  // Not fitUnits: deriving the dose basis throws for units checkAgainstDataset reports.
  const units = datasetUnits(dataset);
  const problems = checkAgainstDataset(spec, {
    route: dataset.route,
    units: {
      time: units.time.symbol,
      concentration: units.concentration.symbol,
      dose: units.dose.symbol,
    },
    covariates: covariateColumns(dataset),
  });
  return problems.length > 0 ? problems : recordProblems(dataset, usedColumns(spec), settings);
}

/** True when the Dataset has records below the limit of quantification. */
export function hasBlqRecords(dataset: Dataset): boolean {
  return (dataset.values.BLQ ?? []).some((flag) => flag === 1);
}

/**
 * The records R fits: the standard columns it reads, the covariates the
 * Models use, and for infusions each dose's duration as DUR. Call it once
 * fitProblems has found nothing.
 */
export function fitRecords(
  dataset: Dataset,
  models: readonly ModelRequest[],
  infusionDuration?: number,
) {
  const columns = [...new Set(models.flatMap((model) => model.covariateColumns))];
  const names = ["ID", "TIME", "DV", "AMT", "EVID", "MDV", "BLQ", "LLOQ", ...columns];
  const records = Object.fromEntries(
    names
      .filter((name) => dataset.values[name] !== undefined)
      .map((name) => [name, dataset.values[name]]),
  );
  const { durations } = infusionDurations(dataset, infusionDuration);
  return durations === null ? records : { ...records, DUR: durations };
}
