/**
 * The fit-model Tool (M3-1, D16): fits a Model Specification to the
 * Project's Dataset with nlmixr2. The Specification is checked against the
 * Dataset here, before R fits anything; R derives the initial values it
 * leaves out, builds the nlmixr2 model, fits it and returns aggregates and
 * per-subject parameters (fit-request.ts, fit-result.ts). The fitted Model as
 * code, the covariance matrix of its estimates and the record-level
 * predictions are kept as the Run's own files, never in the Agent's view.
 */
import { z } from "zod";
import {
  BLQ_HANDLING,
  describeStructure,
  ESTIMATION_METHODS,
  modelReference,
  modelSpecification,
} from "../../model/index.ts";
import { defineTool } from "../../tool/index.ts";
import {
  DEFAULT_SEED,
  fitEstimation,
  fitProblems,
  fitRecords,
  fitUnits,
  hasBlqRecords,
  modelRequest,
} from "./fit-request.ts";
import { engineResult, fitFiles, fitOutput, fitOutputOf, type FitOutput } from "./fit-result.ts";
import { readProjectDataset } from "./project-dataset.ts";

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

/** The output of the fit-model Tool. */
export type FitModelOutput = FitOutput;

export const fitModel = defineTool({
  name: "fit-model",
  description:
    "Fit a Population PK Model, given as a Model Specification, to the Project's Dataset with nlmixr2 (FOCEi, or SAEM with a recorded seed). One to three compartments, first- or zero-order absorption with an optional lag (or none, for IV boluses and infusions, whose durations come from the DUR column or infusionDuration), linear or Michaelis–Menten elimination, exponential between-subject variability with optional correlations, power, linear, exponential or categorical covariate effects, and additive, proportional or combined residual error. Checks the Specification against the Dataset before fitting. Reports typical values with SE, RSE and 95% CI in the stated units, CV% and shrinkage, covariate effects, correlations, residual error, OFV, AIC and BIC, the covariance step and condition number, warnings and counts, the initial values used (with how each was derived), and each subject's individual parameters.",
  version: "0.2.0",
  input,
  output: fitOutput,
  async execute(input, { project, r, signal }) {
    const { dataset, fingerprint } = await readProjectDataset(project);
    const spec = input.model;
    const problems = fitProblems(dataset, spec, input);
    if (problems.length > 0) {
      throw new Error(
        [
          "This Specification cannot be fitted to the Dataset:",
          ...problems.map((p) => `- ${p}`),
        ].join("\n"),
      );
    }

    const units = fitUnits(dataset);
    const request = modelRequest(dataset, spec);
    const estimation = fitEstimation(input.estimation, input.seed);
    const raw = await r.call(
      "fit_model",
      {
        data: fitRecords(dataset, [request], input.infusionDuration),
        ...request,
        units,
        blq: input.blq ?? null,
        estimation,
      },
      { timeoutMs: input.timeLimitMinutes * 60_000, ...(signal === undefined ? {} : { signal }) },
    );
    const result = engineResult.parse(raw);
    const ofv =
      result.objectiveFunction === null ? "no OFV" : `OFV ${result.objectiveFunction.toFixed(2)}`;
    const method = input.estimation === "saem" ? "SAEM" : "FOCEi";
    return {
      output: fitOutputOf(spec, result, {
        basedOn: input.basedOn ?? null,
        datasetFingerprint: fingerprint,
        estimation,
        blq: hasBlqRecords(dataset) ? (input.blq ?? null) : null,
        units,
      }),
      summary: `${method} fit of a ${describeStructure(spec.structure)} to ${String(result.counts.subjects)} subjects: ${ofv}`,
      datasetFingerprint: fingerprint,
      runFiles: fitFiles(result),
    };
  },
  // Aggregates and per-subject parameters under the Dataset's pseudonymous
  // IDs (ADR-0002); the record-level predictions stay in the Run's own files.
  agentView: (result) => result,
});
