/**
 * The fit-model Tool (M3-1, D16): fits a Model Specification to the
 * Project's Dataset with nlmixr2. The Specification is checked against the
 * Dataset here, before R fits anything; R derives the initial values it
 * leaves out, builds the nlmixr2 model, fits it and returns aggregates and
 * per-subject parameters. The fitted Model as code, the covariance matrix of
 * its estimates and the record-level predictions are kept as the Run's own
 * files, never in the Agent's view.
 */
import { z } from "zod";
import { covariateColumns } from "../../dataset/index.ts";
import {
  checkAgainstDataset,
  describeModel,
  describeStructure,
  fittedModel,
  modelParameters,
  modelSpecification,
  modelUnits,
  MODEL_PARAMETERS,
  type ModelParameter,
  type ModelSpecification,
} from "../../model/index.ts";
import { defineTool } from "../../tool/index.ts";
import {
  blqHandled,
  estimationOf,
  fitFiles,
  fitRecords,
  fitRunSummary,
  fitSummary,
  fittingSettings,
  fittingUnits,
  optionalNumber,
  recordProblems,
  withSeedRule,
} from "./fitting.ts";
import { readProjectDataset } from "./project-dataset.ts";

const input = withSeedRule(
  z
    .object({
      model: modelSpecification.describe(
        "The Model to fit, as a Model Specification (format 1). Initial values left out are derived from the Dataset in R and recorded with the fit.",
      ),
      ...fittingSettings,
    })
    .strict(),
);

/** An initial value, and how it was derived when the Specification left it out. */
const derivedBy = z.string().nullable();

const engineResult = fitSummary.extend({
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

type EngineResult = z.output<typeof engineResult>;

const output = z.object({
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
  convergence: fitSummary.shape.convergence,
  /** BLQ records censored or dropped. */
  counts: z.object({ censored: z.number().int(), dropped: z.number().int() }),
  /** Each subject's individual parameters (pseudonymous IDs), in the units of `parameters`, and random effects (η). */
  individualParameters: engineResult.shape.individual,
});

/** The output of the fit-model Tool. */
export type FitModelOutput = z.output<typeof output>;

/** The columns each effect uses, in the order they first appear. */
function usedColumns(spec: ModelSpecification): string[] {
  return [...new Set((spec.covariates ?? []).map((effect) => effect.column))];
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

export const fitModel = defineTool({
  name: "fit-model",
  description:
    "Fit a Population PK Model, given as a Model Specification, to the Project's Dataset with nlmixr2 (FOCEi, or SAEM with a recorded seed). One to three compartments, first- or zero-order absorption with an optional lag (or none, for IV doses), linear or Michaelis–Menten elimination, exponential between-subject variability with optional correlations, power, linear, exponential or categorical covariate effects, and additive, proportional or combined residual error. Checks the Specification against the Dataset before fitting. Reports typical values with SE, RSE and 95% CI in the stated units, CV% and shrinkage, covariate effects, correlations, residual error, OFV, AIC and BIC, the covariance step and condition number, warnings and counts, the initial values used (with how each was derived), and each subject's individual parameters.",
  version: "0.1.0",
  input,
  output,
  async execute(input, { project, r, signal }) {
    const { dataset, fingerprint } = await readProjectDataset(project);
    const spec = input.model;
    const units = fittingUnits(dataset);
    const symbols = {
      time: units.r.time,
      concentration: units.r.concentration,
      dose: units.r.dose,
    };
    const columns = usedColumns(spec);
    const problems = checkAgainstDataset(spec, {
      route: dataset.route,
      units: symbols,
      covariates: covariateColumns(dataset),
    });
    if (problems.length === 0) problems.push(...recordProblems(dataset, columns, input.blq));
    if (problems.length > 0) {
      throw new Error(
        [
          "This Specification cannot be fitted to the Dataset:",
          ...problems.map((p) => `- ${p}`),
        ].join("\n"),
      );
    }

    const derivedUnits = units.derived;
    const parameters = modelParameters(spec.structure);
    const inModel = modelUnits(derivedUnits);
    const perParameter = (unitOf: (name: ModelParameter) => string) =>
      Object.fromEntries(parameters.map((name) => [name, unitOf(name)]));
    const estimation = estimationOf(input);
    const raw = await r.call(
      "fit_model",
      {
        data: fitRecords(dataset, columns),
        specification: spec,
        parameters,
        covariateColumns: columns,
        units: units.r,
        modelUnits: perParameter((name) => inModel[name]),
        reportUnits: perParameter((name) => spec.parameters[name]?.initial?.unit ?? inModel[name]),
        blq: input.blq ?? null,
        estimation,
      },
      { timeoutMs: input.timeLimitMinutes * 60_000, ...(signal === undefined ? {} : { signal }) },
    );
    const result = engineResult.parse(raw);
    return {
      output: {
        fittedModel: {
          label: spec.label ?? null,
          description: describeModel(spec),
          custom: false,
          basedOn: input.basedOn ?? null,
          datasetFingerprint: fingerprint,
          estimation,
          blq: blqHandled(dataset, input.blq),
          objectiveFunction: result.objectiveFunction,
          aic: result.aic,
          bic: result.bic,
          estimatedParameters: result.estimatedParameters,
          subjects: result.counts.subjects,
          observations: result.counts.observations,
        },
        specification: asFitted(spec, result.initialValues),
        units: units.model,
        initialValues: result.initialValues,
        parameters: result.parameters,
        covariateEffects: result.covariateEffects,
        correlations: result.correlations,
        residualError: result.residualError,
        convergence: result.convergence,
        counts: { censored: result.counts.censored, dropped: result.counts.dropped },
        individualParameters: result.individual,
      },
      summary: fitRunSummary(input.estimation, describeStructure(spec.structure), result),
      datasetFingerprint: fingerprint,
      runFiles: fitFiles(result),
    };
  },
  // Aggregates and per-subject parameters under the Dataset's pseudonymous
  // IDs (ADR-0002); the record-level predictions stay in the Run's own files.
  agentView: (result) => result,
});
