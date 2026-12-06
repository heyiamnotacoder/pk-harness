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
import { covariateColumns, datasetUnits, type Dataset } from "../../dataset/index.ts";
import {
  BLQ_HANDLING,
  checkAgainstDataset,
  describeModel,
  describeStructure,
  ESTIMATION_METHODS,
  fittedModel,
  modelParameters,
  modelReference,
  modelSpecification,
  modelUnits,
  MODEL_PARAMETERS,
  type BlqHandling,
  type ModelParameter,
  type ModelSpecification,
} from "../../model/index.ts";
import type { RunFile } from "../../project/index.ts";
import { defineTool } from "../../tool/index.ts";
import { pkParameterUnits } from "../../units/index.ts";
import { readProjectDataset } from "./project-dataset.ts";

/** SAEM's seed when the input gives none, recorded with the fit. */
const DEFAULT_SEED = 1;

const input = z
  .object({
    model: modelSpecification.describe(
      "The Model to fit, as a Model Specification (format 1). Initial values left out are derived from the Dataset in R and recorded with the fit.",
    ),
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
  })
  .strict()
  .refine((value) => value.seed === undefined || value.estimation === "saem", {
    path: ["seed"],
    error: "A seed applies to saem only.",
  });

/** A number the fit may not give, such as an SE when the covariance step failed. */
const optionalNumber = z.number().nullable();

/** An initial value, and how it was derived when the Specification left it out. */
const derivedBy = z.string().nullable();

const engineResult = z.object({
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
  individual: z.array(
    z.object({
      id: z.number(),
      values: z.record(z.string(), optionalNumber),
      randomEffects: z.record(z.string(), optionalNumber),
    }),
  ),
  modelCode: z.string(),
  predictions: z.string(),
  covariance: z.string().nullable(),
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
  convergence: engineResult.shape.convergence,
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

/** Problems that only the Dataset's records show: missing covariates and BLQ records. */
function recordProblems(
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
  return problems;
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

/** The Run's own files: the fitted Model as code, its covariance matrix and the predictions. */
function fitFiles(result: EngineResult): RunFile[] {
  return [
    { name: "model.R", content: `${result.modelCode}\n` },
    ...(result.covariance === null ? [] : [{ name: "covariance.csv", content: result.covariance }]),
    { name: "predictions.csv", content: result.predictions },
  ];
}

/**
 * The records R fits: the standard columns it reads, the covariates the
 * Model uses, and for infusions each dose's duration as DUR.
 */
function fitRecords(
  dataset: Dataset,
  columns: readonly string[],
  durations: readonly (number | null)[] | null,
) {
  const names = ["ID", "TIME", "DV", "AMT", "EVID", "MDV", "BLQ", "LLOQ", ...columns];
  const records = Object.fromEntries(
    names
      .filter((name) => dataset.values[name] !== undefined)
      .map((name) => [name, dataset.values[name]]),
  );
  return durations === null ? records : { ...records, DUR: durations };
}

export const fitModel = defineTool({
  name: "fit-model",
  description:
    "Fit a Population PK Model, given as a Model Specification, to the Project's Dataset with nlmixr2 (FOCEi, or SAEM with a recorded seed). One to three compartments, first- or zero-order absorption with an optional lag (or none, for IV boluses and infusions, whose durations come from the DUR column or infusionDuration), linear or Michaelis–Menten elimination, exponential between-subject variability with optional correlations, power, linear, exponential or categorical covariate effects, and additive, proportional or combined residual error. Checks the Specification against the Dataset before fitting. Reports typical values with SE, RSE and 95% CI in the stated units, CV% and shrinkage, covariate effects, correlations, residual error, OFV, AIC and BIC, the covariance step and condition number, warnings and counts, the initial values used (with how each was derived), and each subject's individual parameters.",
  version: "0.2.0",
  input,
  output,
  async execute(input, { project, r, signal }) {
    const { dataset, fingerprint } = await readProjectDataset(project);
    const spec = input.model;
    const units = datasetUnits(dataset);
    const symbols = {
      time: units.time.symbol,
      concentration: units.concentration.symbol,
      dose: units.dose.symbol,
    };
    const columns = usedColumns(spec);
    const problems = checkAgainstDataset(spec, {
      route: dataset.route,
      units: symbols,
      covariates: covariateColumns(dataset),
    });
    const infusions = infusionDurations(dataset, input.infusionDuration);
    if (problems.length === 0) {
      problems.push(...recordProblems(dataset, columns, input.blq), ...infusions.problems);
    }
    if (problems.length > 0) {
      throw new Error(
        [
          "This Specification cannot be fitted to the Dataset:",
          ...problems.map((p) => `- ${p}`),
        ].join("\n"),
      );
    }

    const derivedUnits = pkParameterUnits(units);
    const parameters = modelParameters(spec.structure);
    const inModel = modelUnits(derivedUnits);
    const perParameter = (unitOf: (name: ModelParameter) => string) =>
      Object.fromEntries(parameters.map((name) => [name, unitOf(name)]));
    const seed = input.estimation === "saem" ? (input.seed ?? DEFAULT_SEED) : null;
    const raw = await r.call(
      "fit_model",
      {
        data: fitRecords(dataset, columns, infusions.durations),
        specification: spec,
        parameters,
        covariateColumns: columns,
        units: { ...symbols, doseBasis: derivedUnits.doseBasis.symbol },
        modelUnits: perParameter((name) => inModel[name]),
        reportUnits: perParameter((name) => spec.parameters[name]?.initial?.unit ?? inModel[name]),
        blq: input.blq ?? null,
        estimation: { method: input.estimation, seed },
      },
      { timeoutMs: input.timeLimitMinutes * 60_000, ...(signal === undefined ? {} : { signal }) },
    );
    const result = engineResult.parse(raw);
    const blqRecords = (dataset.values.BLQ ?? []).some((flag) => flag === 1);
    const ofv =
      result.objectiveFunction === null ? "no OFV" : `OFV ${result.objectiveFunction.toFixed(2)}`;
    const method = input.estimation === "saem" ? "SAEM" : "FOCEi";
    return {
      output: {
        fittedModel: {
          label: spec.label ?? null,
          description: describeModel(spec),
          custom: false,
          basedOn: input.basedOn ?? null,
          datasetFingerprint: fingerprint,
          estimation: { method: input.estimation, seed },
          blq: blqRecords ? (input.blq ?? null) : null,
          objectiveFunction: result.objectiveFunction,
          aic: result.aic,
          bic: result.bic,
          estimatedParameters: result.estimatedParameters,
          subjects: result.counts.subjects,
          observations: result.counts.observations,
        },
        specification: asFitted(spec, result.initialValues),
        units: {
          time: symbols.time,
          concentration: symbols.concentration,
          amount: derivedUnits.doseBasis.symbol,
        },
        initialValues: result.initialValues,
        parameters: result.parameters,
        covariateEffects: result.covariateEffects,
        correlations: result.correlations,
        residualError: result.residualError,
        convergence: result.convergence,
        counts: { censored: result.counts.censored, dropped: result.counts.dropped },
        individualParameters: result.individual,
      },
      summary: `${method} fit of a ${describeStructure(spec.structure)} to ${String(result.counts.subjects)} subjects: ${ofv}`,
      datasetFingerprint: fingerprint,
      runFiles: fitFiles(result),
    };
  },
  // Aggregates and per-subject parameters under the Dataset's pseudonymous
  // IDs (ADR-0002); the record-level predictions stay in the Run's own files.
  agentView: (result) => result,
});
