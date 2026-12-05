/**
 * The fit-model Tool (M3-1, D16): fits a Model Specification to the
 * Project's Dataset with nlmixr2. The Specification is checked against the
 * Dataset here, before R fits anything; R derives the initial values it
 * leaves out, builds the nlmixr2 model, fits it and returns aggregates and
 * per-subject parameters. The fitted Model as code and the record-level
 * predictions are kept as the Run's own files, never in the Agent's view.
 */
import { z } from "zod";
import { STANDARD_COLUMNS, type Dataset } from "../../dataset/index.ts";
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
  type ModelSpecification,
} from "../../model/index.ts";
import { defineTool } from "../../tool/index.ts";
import { pkParameterUnits, type Unit } from "../../units/index.ts";
import { readProjectDataset } from "./project-dataset.ts";

/** SAEM's seed when the input gives none, recorded with the fit. */
const DEFAULT_SEED = 1;

const input = z
  .object({
    specification: modelSpecification.describe(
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
    basedOn: modelReference
      .optional()
      .describe("The Model this one was derived from, as a Model reference such as 0007."),
    timeLimitMinutes: z
      .number()
      .positive()
      .max(24 * 60)
      .default(30)
      .describe("Stop the fit if it runs longer than this. Default: 30 minutes."),
  })
  .strict()
  .refine((value) => value.seed === undefined || value.estimation === "saem", {
    path: ["seed"],
    error: "A seed applies to saem only.",
  });

const maybe = z.number().nullable();

/** An initial value, and how it was derived when the Specification left it out. */
const derivedBy = z.string().nullable();

const engineResult = z.object({
  initialValues: z.object({
    parameters: z.array(
      z.object({ name: z.enum(MODEL_PARAMETERS), value: z.number(), unit: z.string(), derivedBy }),
    ),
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
      estimate: maybe,
      unit: z.string(),
      fixed: z.boolean(),
      seLog: maybe,
      rse: maybe,
      ciLower: maybe,
      ciUpper: maybe,
      variability: z.object({ cv: maybe, shrinkage: maybe }).nullable(),
    }),
  ),
  covariateEffects: z.array(
    z.object({
      parameter: z.enum(MODEL_PARAMETERS),
      column: z.string(),
      form: z.string(),
      reference: z.number(),
      level: maybe,
      estimate: maybe,
      fixed: z.boolean(),
      se: maybe,
      rse: maybe,
      ciLower: maybe,
      ciUpper: maybe,
    }),
  ),
  correlations: z.array(
    z.object({ parameters: z.tuple([z.string(), z.string()]), correlation: z.number() }),
  ),
  residualError: z.object({
    additive: z.object({ estimate: z.number(), unit: z.string(), rse: maybe }).optional(),
    proportional: z.object({ estimate: z.number(), rse: maybe }).optional(),
  }),
  objectiveFunction: maybe,
  aic: maybe,
  bic: maybe,
  estimatedParameters: z.number().int(),
  convergence: z.object({
    covarianceStep: z.enum(["succeeded", "failed"]),
    conditionNumber: maybe,
    warnings: z.array(z.string()),
  }),
  counts: z.object({
    subjects: z.number().int(),
    observations: z.number().int(),
    censored: z.number().int(),
    dropped: z.number().int(),
  }),
  individual: z.array(z.object({ id: z.number(), values: z.record(z.string(), maybe) })),
  modelCode: z.string(),
  predictions: z.string(),
});

const output = z.object({
  /** What every fitted Model carries, for diagnostics, comparison and the Model History. */
  fittedModel,
  /** The Specification as given. */
  specification: modelSpecification,
  /** Time, concentration and dose basis the Model was fitted in. */
  units: z.object({ time: z.string(), concentration: z.string(), amount: z.string() }),
  /** Every initial value the fit started from, in the Model's units, with how each was derived when the Specification left it out. */
  initialValues: engineResult.shape.initialValues,
  /**
   * Typical values back-transformed, in the unit the Specification gave the
   * initial value in, else the Model's. seLog is the SE on the log scale on
   * which they are estimated; rse (100 × seLog) approximates the %RSE of the
   * back-transformed value. variability: CV% and shrinkage (SD-based, %).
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
  /** Each subject's individual parameters (pseudonymous IDs), in the units of `parameters`. */
  individualParameters: engineResult.shape.individual,
});

/** The output of the fit-model Tool. */
export type FitModelOutput = z.output<typeof output>;

/** The Dataset's covariate columns: every column that is not a standard one. */
function covariateColumns(dataset: Dataset): string[] {
  const standard: readonly string[] = STANDARD_COLUMNS;
  return dataset.columns.map((c) => c.name).filter((name) => !standard.includes(name));
}

function unitOf(dataset: Dataset, name: string): Unit {
  const unit = dataset.columns.find((c) => c.name === name)?.unit;
  if (unit === undefined || unit === null)
    throw new Error(`The Dataset's ${name} column has no unit.`);
  return unit;
}

/** The columns each effect uses, in the order they first appear. */
function usedColumns(spec: ModelSpecification): string[] {
  return [...new Set((spec.covariates ?? []).map((effect) => effect.column))];
}

/** Problems that only the Dataset's records show: missing covariate values and BLQ records. */
function recordProblems(
  dataset: Dataset,
  columns: readonly string[],
  blq: string | undefined,
): string[] {
  const problems: string[] = [];
  for (const column of columns) {
    const missing = (dataset.values[column] ?? []).filter((value) => value === null).length;
    if (missing > 0) {
      problems.push(
        `${column} has no value on ${String(missing)} records: fill them in and import the Dataset again, or leave the effect out.`,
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

/** The records R fits: the standard columns it reads and the covariates the Model uses. */
function fitRecords(dataset: Dataset, columns: readonly string[]) {
  const names = ["ID", "TIME", "DV", "AMT", "EVID", "MDV", "BLQ", "LLOQ", ...columns];
  return Object.fromEntries(
    names
      .filter((name) => dataset.values[name] !== undefined)
      .map((name) => [name, dataset.values[name]]),
  );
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
    const spec = input.specification;
    const units = {
      time: unitOf(dataset, "TIME"),
      concentration: unitOf(dataset, "DV"),
      dose: unitOf(dataset, "AMT"),
    };
    const columns = usedColumns(spec);
    const problems = [
      ...checkAgainstDataset(spec, {
        route: dataset.route,
        units: {
          time: units.time.symbol,
          concentration: units.concentration.symbol,
          dose: units.dose.symbol,
        },
        covariates: covariateColumns(dataset),
      }),
    ];
    if (problems.length === 0) problems.push(...recordProblems(dataset, columns, input.blq));
    if (problems.length > 0) {
      throw new Error(
        [
          "This Specification cannot be fitted to the Dataset:",
          ...problems.map((p) => `- ${p}`),
        ].join("\n"),
      );
    }

    const derived = pkParameterUnits(units);
    const parameters = modelParameters(spec.structure);
    const inModel = modelUnits(derived);
    const pick = (unitFor: (name: (typeof parameters)[number]) => string) =>
      Object.fromEntries(parameters.map((name) => [name, unitFor(name)]));
    const seed = input.estimation === "saem" ? (input.seed ?? DEFAULT_SEED) : null;
    const raw = await r.call(
      "fit_model",
      {
        data: fitRecords(dataset, columns),
        specification: spec,
        parameters,
        covariateColumns: columns,
        units: {
          time: units.time.symbol,
          concentration: units.concentration.symbol,
          dose: units.dose.symbol,
          doseBasis: derived.doseBasis.symbol,
        },
        modelUnits: pick((name) => inModel[name]),
        reportUnits: pick((name) => spec.parameters[name]?.initial?.unit ?? inModel[name]),
        blq: input.blq ?? null,
        estimation: { method: input.estimation, seed },
      },
      { timeoutMs: input.timeLimitMinutes * 60_000, ...(signal === undefined ? {} : { signal }) },
    );
    const result = engineResult.parse(raw);
    const blqRecords = (dataset.values.BLQ ?? []).some((flag) => flag === 1);
    const description = describeModel(spec);
    const fitted = {
      label: spec.label ?? null,
      description,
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
    };
    const ofv =
      result.objectiveFunction === null ? "no OFV" : `OFV ${result.objectiveFunction.toFixed(2)}`;
    return {
      output: {
        fittedModel: fitted,
        specification: spec,
        units: {
          time: units.time.symbol,
          concentration: units.concentration.symbol,
          amount: derived.doseBasis.symbol,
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
      summary: `${input.estimation === "saem" ? "SAEM" : "FOCEi"} fit of a ${describeStructure(spec.structure)} to ${String(result.counts.subjects)} subjects: ${ofv}`,
      datasetFingerprint: fingerprint,
      runFiles: [
        { name: "model.R", content: `${result.modelCode}\n` },
        { name: "predictions.csv", content: result.predictions },
      ],
    };
  },
  // Aggregates and per-subject parameters under the Dataset's pseudonymous
  // IDs (ADR-0002); the record-level predictions stay in the Run's own files.
  agentView: (result) => result,
});
