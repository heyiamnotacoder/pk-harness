/**
 * What R returns for one fitted Model Specification, and the output every
 * Tool that fits Specifications gives for each (fit-model for its one Model,
 * fit-models for each Candidate Model): the FittedModel summary, the
 * Specification as fitted, estimates with their uncertainty, convergence,
 * counts and each subject's parameters, with the fitted Model as code, its
 * covariance matrix and the record-level predictions kept as the Run's own
 * files, never in the Agent's view.
 */
import { z } from "zod";
import {
  describeModel,
  fittedModel,
  MODEL_FILES,
  type FittedModel,
  MODEL_PARAMETERS,
  modelSpecification,
  type ModelEstimates,
  type ModelSpecification,
} from "../../model/index.ts";
import type { RunFile, RunRecord } from "../../project/index.ts";
import type { Dataset } from "../../dataset/index.ts";
import {
  fitEstimation,
  fitUnits,
  hasBlqRecords,
  type FitEstimation,
  type FittingSettings,
  type FitUnits,
} from "./fit-request.ts";

/** A number the fit may not give, such as an SE when the covariance step failed. */
export const optionalNumber = z.number().nullable();

/** An initial value, and how it was derived when the Specification left it out. */
const derivedBy = z.string().nullable();

/** What R returns for every fit, whatever its Model (fit_summary in r/R/fit.R). */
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

/** What R's fit_model returns for one Model. */
export const engineResult = fitSummary.extend({
  initialValues: z.object({
    parameters: z.array(
      z.object({ name: z.enum(MODEL_PARAMETERS), value: z.number(), unit: z.string(), derivedBy }),
    ),
    variability: z.array(
      z.object({ parameter: z.enum(MODEL_PARAMETERS), cv: z.number(), derivedBy }),
    ),
    /** The correlation correlated random effects start from; null without correlations. */
    correlation: optionalNumber,
    covariates: z.array(
      z.object({
        parameter: z.enum(MODEL_PARAMETERS),
        column: z.string(),
        form: z.string(),
        reference: z.number(),
        referenceDerivedBy: derivedBy,
        levels: z.array(z.number()).nullable(),
        initial: z.number(),
        derivedBy,
      }),
    ),
    residualError: z.object({
      additive: z.object({ value: z.number(), unit: z.string(), derivedBy }).optional(),
      proportional: z.object({ value: z.number(), derivedBy }).optional(),
    }),
  }),
  parameters: z.array(
    z.object({
      name: z.enum(MODEL_PARAMETERS),
      estimate: optionalNumber,
      unit: z.string(),
      fixed: z.boolean(),
      logEstimate: optionalNumber,
      se: optionalNumber,
      rse: optionalNumber,
      ciLower: optionalNumber,
      ciUpper: optionalNumber,
      variability: z.object({ cv: optionalNumber, shrinkage: optionalNumber }).nullable(),
    }),
  ),
  covariateEffects: z.array(
    z.object({
      parameter: z.enum(MODEL_PARAMETERS),
      column: z.string(),
      form: z.string(),
      reference: z.number(),
      level: optionalNumber,
      estimate: optionalNumber,
      fixed: z.boolean(),
      se: optionalNumber,
      rse: optionalNumber,
      ciLower: optionalNumber,
      ciUpper: optionalNumber,
    }),
  ),
  correlations: z.array(
    z.object({ parameters: z.tuple([z.string(), z.string()]), correlation: z.number() }),
  ),
  residualError: z.object({
    additive: z.object({ estimate: z.number(), unit: z.string(), rse: optionalNumber }).optional(),
    proportional: z.object({ estimate: z.number(), rse: optionalNumber }).optional(),
  }),
  individual: z.array(
    z.object({
      id: z.number(),
      values: z.record(z.string(), optionalNumber),
      randomEffects: z.record(z.string(), optionalNumber),
    }),
  ),
});

export type EngineResult = z.output<typeof engineResult>;

/** The output for one fitted Specification. */
export const fitOutput = z.object({
  /** What every fitted Model carries, for diagnostics, comparison and the Model History. */
  fittedModel,
  /**
   * The Specification as fitted: every initial value filled in (derived ones
   * in the Model's units) and median references replaced by their value.
   * `initialValues` marks which were derived, and how.
   */
  specification: modelSpecification,
  /** Time, concentration and dose basis the Model was fitted in. */
  units: z.object({ time: z.string(), concentration: z.string(), amount: z.string() }),
  /** Every initial value the fit started from, in the Model's units, with how each was derived when the Specification left it out (derivedBy null when given). */
  initialValues: engineResult.shape.initialValues,
  /**
   * Typical values: `estimate` back-transformed, with its 95% CI, in the unit
   * the Specification gave the initial value in, else the Model's;
   * `logEstimate` and `se` on the log scale they are estimated on; `rse`
   * (100 × se) approximates the %RSE of the back-transformed value.
   * variability: CV% and shrinkage (SD-based, %).
   */
  parameters: engineResult.shape.parameters,
  /** θ of each covariate effect (one per category other than the reference, for categorical ones). */
  covariateEffects: engineResult.shape.covariateEffects,
  correlations: engineResult.shape.correlations,
  /** Residual error SDs: additive in the concentration unit, proportional as a fraction. */
  residualError: engineResult.shape.residualError,
  convergence: engineResult.shape.convergence,
  /** BLQ records censored or dropped. */
  counts: z.object({ censored: z.number().int(), dropped: z.number().int() }),
  /** Each subject's individual parameters (pseudonymous IDs), in the units of `parameters`, and random effects (η). */
  individualParameters: engineResult.shape.individual,
});

/** The output for one fitted Specification: fit-model's whole output, one Candidate Model's of fit-models. */
export type FitOutput = z.output<typeof fitOutput>;

/** What a fit estimated, as a Specification's initial values can take them. */
const fitEstimates = fitOutput.pick({
  parameters: true,
  covariateEffects: true,
  residualError: true,
});

/**
 * Where a fitted Specification's fit ended, from its Run's record: the Run's
 * output, or its Candidate Model's. Null when the record holds no estimates
 * this version reads.
 */
export function estimatesIn(record: RunRecord, candidate: string | null): ModelEstimates | null {
  const output =
    candidate === null
      ? record.output
      : z
          .object({ candidates: z.array(z.object({ name: z.string() }).loose()) })
          .safeParse(record.output)
          .data?.candidates.find((c) => c.name === candidate);
  const parsed = fitEstimates.safeParse(output);
  return parsed.success ? parsed.data : null;
}

/** The Specification with the initial values and references R resolved filled in. */
function asFitted(spec: ModelSpecification, initial: EngineResult["initialValues"]) {
  const parameters = Object.fromEntries(
    initial.parameters.map(({ name, value, unit }) => {
      const given = spec.parameters[name] ?? {};
      const cv = initial.variability.find((v) => v.parameter === name)?.cv;
      return [
        name,
        {
          ...given,
          initial: given.initial ?? { value, unit },
          ...(given.variability === undefined ? {} : { variability: { ...given.variability, cv } }),
        },
      ];
    }),
  );
  const covariates = (spec.covariates ?? []).map((effect, index) => {
    const resolved = initial.covariates[index];
    return resolved === undefined
      ? effect
      : { ...effect, reference: resolved.reference, initial: resolved.initial };
  });
  const { additive, proportional } = initial.residualError;
  return {
    ...spec,
    parameters,
    ...(spec.covariates === undefined ? {} : { covariates }),
    residualError: {
      ...spec.residualError,
      ...(additive === undefined
        ? {}
        : {
            additive: spec.residualError.additive ?? { value: additive.value, unit: additive.unit },
          }),
      ...(proportional === undefined ? {} : { proportional: proportional.value }),
    },
  };
}

/** The Run's own files, in the Run's folder or a folder of its own (a Candidate Model's): the fitted Model as code, its covariance matrix and the predictions. */
export function fitFiles(result: FitSummary, folder: string | null = null): RunFile[] {
  const name = (file: string) => (folder === null ? file : `${folder}/${file}`);
  return [
    { name: name(MODEL_FILES.model), content: `${result.modelCode}\n` },
    ...(result.covariance === null
      ? []
      : [{ name: name(MODEL_FILES.covariance), content: result.covariance }]),
    { name: name(MODEL_FILES.predictions), content: result.predictions },
  ];
}

/** A fit's Run summary: "FOCEi fit of a <model> to 24 subjects: OFV 123.45". */
export function fitRunSummary(
  estimation: FitEstimation,
  model: string,
  result: FitSummary,
): string {
  const ofv =
    result.objectiveFunction === null ? "no OFV" : `OFV ${result.objectiveFunction.toFixed(2)}`;
  const method = estimation.method === "saem" ? "SAEM" : "FOCEi";
  return `${method} fit of a ${model} to ${String(result.counts.subjects)} subjects: ${ofv}`;
}

/** How a Specification was fitted, which the FittedModel summary records. */
export interface FitContext {
  readonly basedOn: string | null;
  readonly datasetFingerprint: string;
  readonly estimation: FitEstimation;
  /** How BLQ records were handled; null when the Dataset has none. */
  readonly blq: FitOutput["fittedModel"]["blq"];
  readonly units: FitUnits;
}

/** How a fitting Tool's input fits Models to the Dataset, as each FittedModel records it. */
export function fitContextOf(
  dataset: Dataset,
  datasetFingerprint: string,
  settings: FittingSettings,
): FitContext {
  return {
    basedOn: settings.basedOn ?? null,
    datasetFingerprint,
    estimation: fitEstimation(settings.estimation, settings.seed),
    blq: hasBlqRecords(dataset) ? (settings.blq ?? null) : null,
    units: fitUnits(dataset),
  };
}

/** What a FittedModel summary says of the Model itself, beside how it was fitted. */
export interface ModelIdentity {
  readonly label: string | null;
  readonly description: string;
  readonly custom: boolean;
  /** A Custom Model's text. */
  readonly code?: string;
}

/** The FittedModel summary of a fit, from the Model, how it was fitted and what R returned. */
export function fittedModelOf(
  model: ModelIdentity,
  result: FitSummary,
  context: FitContext,
): FittedModel {
  return {
    ...model,
    basedOn: context.basedOn,
    datasetFingerprint: context.datasetFingerprint,
    estimation: context.estimation,
    blq: context.blq,
    objectiveFunction: result.objectiveFunction,
    aic: result.aic,
    bic: result.bic,
    estimatedParameters: result.estimatedParameters,
    subjects: result.counts.subjects,
    observations: result.counts.observations,
  };
}

/** The units a Model was fitted in, as a fit's output states them. */
export function fittedUnits(units: FitUnits) {
  return { time: units.time, concentration: units.concentration, amount: units.doseBasis };
}

/** BLQ records censored or dropped, as a fit's output states them. */
export function blqCounts(result: FitSummary) {
  return { censored: result.counts.censored, dropped: result.counts.dropped };
}

/** The output for one Specification from what R returned for it. */
export function fitOutputOf(
  spec: ModelSpecification,
  result: EngineResult,
  context: FitContext,
): FitOutput {
  return {
    fittedModel: fittedModelOf(
      { label: spec.label ?? null, description: describeModel(spec), custom: false },
      result,
      context,
    ),
    specification: asFitted(spec, result.initialValues),
    units: fittedUnits(context.units),
    initialValues: result.initialValues,
    parameters: result.parameters,
    covariateEffects: result.covariateEffects,
    correlations: result.correlations,
    residualError: result.residualError,
    convergence: result.convergence,
    counts: blqCounts(result),
    individualParameters: result.individual,
  };
}
