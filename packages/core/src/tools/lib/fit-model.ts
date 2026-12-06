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
import { describeStructure, modelSpecification } from "../../model/index.ts";
import { defineTool } from "../../tool/index.ts";
import {
  fitCallOptions,
  fitProblems,
  fitRecords,
  fittingSettings,
  modelRequest,
  withSeedRule,
} from "./fit-request.ts";
import {
  engineResult,
  fitFiles,
  fitOutput,
  fitContextOf,
  fitOutputOf,
  fitRunSummary,
  type FitOutput,
} from "./fit-result.ts";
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

    const context = fitContextOf(dataset, fingerprint, input);
    const request = modelRequest(dataset, spec);
    const raw = await r.call(
      "fit_model",
      {
        data: fitRecords(dataset, [request], input.infusionDuration),
        ...request,
        units: context.units,
        blq: input.blq ?? null,
        estimation: context.estimation,
      },
      fitCallOptions(input, signal),
    );
    const result = engineResult.parse(raw);
    return {
      output: fitOutputOf(spec, result, context),
      summary: fitRunSummary(context.estimation, describeStructure(spec.structure), result),
      datasetFingerprint: fingerprint,
      runFiles: fitFiles(result),
    };
  },
  // Aggregates and per-subject parameters under the Dataset's pseudonymous
  // IDs (ADR-0002); the record-level predictions stay in the Run's own files.
  agentView: (result) => result,
});
