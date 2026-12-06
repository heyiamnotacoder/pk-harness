/**
 * The fit-custom-model Tool (M3-4, D16, ADR-0007): fits a Custom Model, the
 * text of an nlmixr2 model function, to the Project's Dataset. R parses the
 * text and checks its syntax tree against an allow-list, never running it as
 * R code: a first call checks it, so that refusals (each with its line and
 * reason) and the Dataset columns it names are known before anything is
 * fitted, and the fitting call checks it again before nlmixr2 sees it. Its
 * FittedModel says `custom: true` and keeps the text. The Run's own files are
 * fit-model's: the fitted Model as code, its covariance matrix and the
 * predictions.
 */
import { z } from "zod";
import { covariateColumns } from "../../dataset/index.ts";
import { fittedModel } from "../../model/index.ts";
import { defineTool } from "../../tool/index.ts";
import {
  fitEstimation,
  fittingSettings,
  fitUnits,
  hasBlqRecords,
  recordProblems,
  recordsWith,
  withSeedRule,
} from "./fit-request.ts";
import { fitFiles, fitRunSummary, fitSummary, optionalNumber } from "./fit-result.ts";
import { readProjectDataset } from "./project-dataset.ts";

/** Longer than any model function a person or the Agent writes by hand. */
const MAX_CODE_LENGTH = 20_000;

const input = withSeedRule(
  z
    .object({
      model: z
        .string()
        .min(1)
        .max(MAX_CODE_LENGTH)
        .describe(
          "The text of an nlmixr2 model function: function() { ini({ ... }); model({ ... }) }. Every initial value is given in ini().",
        ),
      label: z
        .string()
        .min(1)
        .max(80)
        .optional()
        .describe("A short name for the Model, shown in the Model History, such as transit-3."),
      ...fittingSettings,
    })
    .strict(),
);

const check = z.object({
  refusals: z.array(z.object({ line: z.number().int(), reason: z.string() })),
  /** The Dataset's covariate columns the model names. */
  columns: z.array(z.string()),
});

const engineResult = fitSummary.extend({
  parameters: z.array(
    z.object({
      name: z.string(),
      label: z.string().nullable(),
      estimate: optionalNumber,
      backTransformed: optionalNumber,
      fixed: z.boolean(),
      se: optionalNumber,
      rse: optionalNumber,
      ciLower: optionalNumber,
      ciUpper: optionalNumber,
      variability: z.object({ cv: optionalNumber, shrinkage: optionalNumber }).nullable(),
    }),
  ),
  randomEffects: z.array(
    z.object({
      name: z.string(),
      variance: optionalNumber,
      fixed: z.boolean(),
      shrinkage: optionalNumber,
    }),
  ),
  correlations: z.array(
    z.object({ randomEffects: z.tuple([z.string(), z.string()]), correlation: z.number() }),
  ),
  individual: z.array(
    z.object({
      id: z.number(),
      values: z.record(z.string(), optionalNumber),
      randomEffects: z.record(z.string(), optionalNumber),
    }),
  ),
});

const output = z.object({
  /** What every fitted Model carries; `custom` is true and `code` holds the text as given. */
  fittedModel,
  /** Time, concentration and dose basis the Model was fitted in: concentration = amount / volume. */
  units: z.object({ time: z.string(), concentration: z.string(), amount: z.string() }),
  /**
   * Every θ by its name in the text, with its label: `estimate` on the scale
   * it is estimated on, with SE and RSE%; `backTransformed` and the 95% CI as
   * nlmixr2 back-transforms them (exponentiated for a θ in exp(θ + η));
   * variability: CV% and shrinkage (SD-based, %) of its random effect.
   */
  parameters: engineResult.shape.parameters,
  /** Each random effect's variance (ω²) and shrinkage (SD-based, %). */
  randomEffects: engineResult.shape.randomEffects,
  correlations: engineResult.shape.correlations,
  convergence: fitSummary.shape.convergence,
  /** BLQ records censored or dropped. */
  counts: z.object({ censored: z.number().int(), dropped: z.number().int() }),
  /** Each subject's values of the model's variables that have a random effect, and its random effects (pseudonymous IDs). */
  individualParameters: engineResult.shape.individual,
});

/** The output of the fit-custom-model Tool. */
export type FitCustomModelOutput = z.output<typeof output>;

function refused(heading: string, problems: readonly string[]): Error {
  return new Error([heading, ...problems.map((p) => `- ${p}`)].join("\n"));
}

export const fitCustomModel = defineTool({
  name: "fit-custom-model",
  description:
    "Fit a Custom Model, written in nlmixr2's model language, to the Project's Dataset (FOCEi, or SAEM with a recorded seed). Use it only for a structure a Model Specification cannot express (transit compartments, parallel absorption, bioavailability, target-mediated disposition); it is always flagged as custom. The text is parsed and checked, never run as R code: it is one function() { ini({ ... }); model({ ... }) }. ini() gives every θ an initial value (a number or arithmetic on numbers, c(lower, value, upper), fix(...), then optionally label(\"...\")) and each random effect a variance with ~ (eta.cl ~ 0.1, or a block eta.cl + eta.v ~ c(...)). model() assigns variables, d/dt(state), state(0) and alag/f/rate/dur(state), uses + - * / ^, comparisons, if/else, exp, log, sqrt and nlmixr2's other mathematical functions, linCmt() and transit(), and states the residual error with ~ add(), prop() and nlmixr2's other error functions. Names are the model's parameters, random effects, states and variables, the Dataset's covariate columns, and t/time/tad/podo. Any other function, ::, $, @, backticks and strings outside label() are refused with the line and the reason. Time is in the Dataset's TIME unit, doses are converted to DV's amount unit so that concentration = amount / volume, and doses enter the first compartment the model defines. Reports every θ with SE, RSE and 95% CI, back-transformed values, CV% and shrinkage, ω² and correlations, OFV, AIC and BIC, the covariance step and condition number, warnings and counts, and each subject's values of the variables that carry a random effect.",
  version: "0.1.0",
  input,
  output,
  async execute(input, { project, r, signal }) {
    const { dataset, fingerprint } = await readProjectDataset(project);
    const covariates = covariateColumns(dataset);
    const checked = check.parse(
      await r.call("check_custom_model", { code: input.model, columns: covariates }),
    );
    if (checked.refusals.length > 0) {
      throw refused(
        "This Custom Model cannot be fitted:",
        checked.refusals.map(({ line, reason }) => `line ${String(line)}: ${reason}`),
      );
    }
    const problems = recordProblems(dataset, checked.columns, input.blq);
    if (problems.length > 0) {
      throw refused("This Custom Model cannot be fitted to the Dataset:", problems);
    }

    const units = fitUnits(dataset);
    const estimation = fitEstimation(input.estimation, input.seed);
    const raw = await r.call(
      "fit_custom_model",
      {
        data: recordsWith(dataset, checked.columns),
        code: input.model,
        columns: covariates,
        units,
        blq: input.blq ?? null,
        estimation,
      },
      { timeoutMs: input.timeLimitMinutes * 60_000, ...(signal === undefined ? {} : { signal }) },
    );
    const result = engineResult.parse(raw);
    return {
      output: {
        fittedModel: {
          label: input.label ?? null,
          description: input.label === undefined ? "Custom Model" : `Custom Model ${input.label}`,
          custom: true,
          code: input.model,
          basedOn: input.basedOn ?? null,
          datasetFingerprint: fingerprint,
          estimation,
          blq: hasBlqRecords(dataset) ? (input.blq ?? null) : null,
          objectiveFunction: result.objectiveFunction,
          aic: result.aic,
          bic: result.bic,
          estimatedParameters: result.estimatedParameters,
          subjects: result.counts.subjects,
          observations: result.counts.observations,
        },
        units: {
          time: units.time,
          concentration: units.concentration,
          amount: units.doseBasis,
        },
        parameters: result.parameters,
        randomEffects: result.randomEffects,
        correlations: result.correlations,
        convergence: result.convergence,
        counts: { censored: result.counts.censored, dropped: result.counts.dropped },
        individualParameters: result.individual,
      },
      summary: fitRunSummary(estimation, "Custom Model", result),
      datasetFingerprint: fingerprint,
      runFiles: fitFiles(result),
    };
  },
  // Aggregates, the text as given and per-subject values under the Dataset's
  // pseudonymous IDs (ADR-0002); record-level predictions stay in the Run's
  // own files.
  agentView: (result) => result,
});
