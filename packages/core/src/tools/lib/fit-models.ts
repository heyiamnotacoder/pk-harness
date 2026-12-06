/**
 * The fit-models Tool (M3-5, D32): fits several named Candidate Models to
 * the Project's Dataset in parallel inside one R call, with the fitting
 * settings they share, and records one Run. Each candidate is checked
 * against the Dataset before R fits anything, built and fitted exactly as
 * fit-model fits a Specification (fit-request.ts, fit-result.ts), and kept
 * in a folder of the Run's own named after it. A candidate whose fit fails
 * is reported failed while the others succeed; the Run fails only when none
 * fits. Cancelling stops R with every worker it started (rbridge).
 */
import { z } from "zod";
import {
  candidateName,
  describeModel,
  modelSpecification,
  type ModelSpecification,
} from "../../model/index.ts";
import { defineTool } from "../../tool/index.ts";
import {
  fitCallOptions,
  fitProblems,
  fitRecords,
  fittingSettings,
  modelRequest,
  withSeedRule,
} from "./fit-request.ts";
import { engineResult, fitContextOf, fitFiles, fitOutput, fitOutputOf } from "./fit-result.ts";
import { readProjectDataset } from "./project-dataset.ts";

/** Candidates in one call: more would only queue behind the machine's cores. */
const MAX_CANDIDATES = 12;

const candidate = z
  .object({
    name: candidateName.describe(
      "The Candidate Model's name, used in its Model reference (<run>/<name>): lower-case letters, digits and hyphens, such as two-cmt.",
    ),
    model: modelSpecification.describe(
      "The Candidate Model as a Model Specification (format 1). Initial values left out are derived from the Dataset in R.",
    ),
  })
  .strict();

const input = withSeedRule(
  z
    .object({
      candidates: z
        .array(candidate)
        .min(2)
        .max(MAX_CANDIDATES)
        .describe(
          `The Candidate Models to fit side by side, 2 to ${String(MAX_CANDIDATES)}, each with a name of its own.`,
        ),
      ...fittingSettings,
    })
    .strict()
    .superRefine((value, ctx) => {
      const seen = new Set<string>();
      value.candidates.forEach(({ name }, index) => {
        if (seen.has(name)) {
          ctx.addIssue({
            code: "custom",
            path: ["candidates", index, "name"],
            message: `The name ${name} is given to more than one Candidate Model.`,
          });
        }
        seen.add(name);
      });
    }),
);

/** What R returns for each candidate, in the order they were given. */
const engineOutcomes = z.array(
  z.discriminatedUnion("status", [
    z.object({
      name: z.string(),
      status: z.literal("succeeded"),
      result: engineResult,
      /** AIC above the lowest of the Run's candidates, computed in R; null without an AIC. */
      deltaAic: z.number().nullable(),
    }),
    z.object({ name: z.string(), status: z.literal("failed"), error: z.string() }),
  ]),
);

const comparisonRow = z.object({
  name: candidateName,
  status: z.enum(["succeeded", "failed"]),
  /** The Model in words. */
  description: z.string(),
  objectiveFunction: z.number().nullable(),
  aic: z.number().nullable(),
  bic: z.number().nullable(),
  /** AIC above the lowest of the Run's candidates; 0 for the lowest, null without an AIC. */
  deltaAic: z.number().nullable(),
  estimatedParameters: z.number().int().nullable(),
  covarianceStep: z.enum(["succeeded", "failed"]).nullable(),
  conditionNumber: z.number().nullable(),
});

const output = z.object({
  /**
   * Each Candidate Model in the order given: a fit-model output with its
   * name, or why its fit failed. Its Model reference is <run>/<name>.
   */
  candidates: z.array(
    z.discriminatedUnion("status", [
      fitOutput.extend({ name: candidateName, status: z.literal("succeeded") }),
      z.object({ name: candidateName, status: z.literal("failed"), error: z.string() }),
    ]),
  ),
  /** The candidates side by side, lowest AIC first, failed ones last. */
  comparison: z.array(comparisonRow),
});

/** The output of the fit-models Tool. */
export type FitModelsOutput = z.output<typeof output>;
type Candidates = FitModelsOutput["candidates"];
type ComparisonRow = z.output<typeof comparisonRow>;

/** One fitted or failed candidate, with what the comparison needs from R and the input. */
interface Fitted {
  readonly candidate: Candidates[number];
  readonly spec: ModelSpecification;
  readonly deltaAic: number | null;
}

/** The candidates side by side, lowest AIC first; those without one, then failed ones, last. */
function comparison(fitted: readonly Fitted[]): ComparisonRow[] {
  const rows = fitted.map(({ candidate: c, spec, deltaAic }): ComparisonRow => {
    const common = { name: c.name, description: describeModel(spec) };
    if (c.status === "failed") {
      return {
        ...common,
        status: "failed",
        objectiveFunction: null,
        aic: null,
        bic: null,
        deltaAic: null,
        estimatedParameters: null,
        covarianceStep: null,
        conditionNumber: null,
      };
    }
    const { objectiveFunction, aic, bic, estimatedParameters } = c.fittedModel;
    return {
      ...common,
      status: "succeeded",
      objectiveFunction,
      aic,
      bic,
      deltaAic,
      estimatedParameters,
      covarianceStep: c.convergence.covarianceStep,
      conditionNumber: c.convergence.conditionNumber,
    };
  });
  const rank = (row: ComparisonRow) => (row.status === "failed" ? 2 : row.aic === null ? 1 : 0);
  return rows.sort((a, b) => rank(a) - rank(b) || (a.aic ?? 0) - (b.aic ?? 0));
}

const unanswered = () =>
  new Error("R did not answer for the Candidate Models it was given, in their order.");

export const fitModels = defineTool({
  name: "fit-models",
  description:
    "Fit several Candidate Models side by side, in parallel inside R, to the Project's Dataset: each a named Model Specification, fitted as fit-model fits one, with the estimation method, BLQ handling, basedOn and time limit they share. Use it to compare structures (one, two or three compartments, absorption, error models) in the time of the slowest fit. Each candidate's results are those of a fit-model Run; a table compares OFV, AIC (with ΔAIC from the lowest), BIC, parameter counts and the covariance step. A candidate whose fit fails is reported with its error while the others succeed. Each candidate is then a Model with the reference <run>/<name>, for diagnose-model, compare-models and select-model.",
  version: "0.1.0",
  input,
  output,
  async execute(input, { project, r, signal }) {
    const { dataset, fingerprint } = await readProjectDataset(project);
    const refused = input.candidates.flatMap(({ name, model }) => {
      const problems = fitProblems(dataset, model, input);
      return problems.length === 0
        ? []
        : [
            `Candidate Model ${name} cannot be fitted to the Dataset:`,
            ...problems.map((p) => `- ${p}`),
          ];
    });
    if (refused.length > 0) throw new Error(refused.join("\n"));

    const context = fitContextOf(dataset, fingerprint, input);
    const requests = input.candidates.map(({ model }) => modelRequest(dataset, model));
    const raw = await r.call(
      "fit_models",
      {
        data: fitRecords(dataset, requests, input.infusionDuration),
        units: context.units,
        blq: input.blq ?? null,
        estimation: context.estimation,
        candidates: input.candidates.map(({ name }, index) => ({ name, ...requests[index] })),
      },
      fitCallOptions(input, signal),
    );
    const outcomes = engineOutcomes.parse(raw);
    if (outcomes.length !== input.candidates.length) throw unanswered();
    const fitted = input.candidates.map(({ name, model: spec }, index): Fitted => {
      const outcome = outcomes[index];
      if (outcome?.name !== name) throw unanswered();
      return outcome.status === "failed"
        ? { candidate: outcome, spec, deltaAic: null }
        : {
            candidate: { name, status: "succeeded", ...fitOutputOf(spec, outcome.result, context) },
            spec,
            deltaAic: outcome.deltaAic,
          };
    });
    const candidates = fitted.map(({ candidate }) => candidate);
    const succeeded = candidates.filter((c) => c.status === "succeeded").length;
    if (succeeded === 0) {
      throw new Error(
        [
          "No Candidate Model could be fitted:",
          ...candidates.map((c) => `- ${c.name}: ${c.status === "failed" ? c.error : ""}`),
        ].join("\n"),
      );
    }
    const table = comparison(fitted);
    const best = table[0]?.aic === null ? undefined : table[0];
    return {
      output: { candidates, comparison: table },
      summary: `${input.estimation === "saem" ? "SAEM" : "FOCEi"}: ${String(succeeded)} of ${String(candidates.length)} Candidate Models fitted${best === undefined ? "" : `; lowest AIC: ${best.name}`}`,
      datasetFingerprint: fingerprint,
      runFiles: outcomes.flatMap((outcome) =>
        outcome.status === "succeeded" ? fitFiles(outcome.result, outcome.name) : [],
      ),
    };
  },
  // Each candidate's view is fit-model's: aggregates and per-subject
  // parameters under pseudonymous IDs (ADR-0002); record-level predictions
  // stay in the Run's own files.
  agentView: (result) => result,
});
