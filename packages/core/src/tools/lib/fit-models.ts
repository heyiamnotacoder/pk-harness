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
import type { RunFile } from "../../project/index.ts";
import { defineTool } from "../../tool/index.ts";
import {
  fitEstimation,
  fitProblems,
  fitRecords,
  fitSettings,
  fitUnits,
  hasBlqRecords,
  modelRequest,
  withSeedOnlyForSaem,
} from "./fit-request.ts";
import {
  engineResult,
  fitFiles,
  fitOutput,
  fitOutputOf,
  type EngineResult,
  type FitContext,
} from "./fit-result.ts";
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

const input = withSeedOnlyForSaem(
  z
    .object({
      candidates: z
        .array(candidate)
        .min(2)
        .max(MAX_CANDIDATES)
        .describe(
          `The Candidate Models to fit side by side, 2 to ${String(MAX_CANDIDATES)}, each with a name of its own.`,
        ),
      ...fitSettings,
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
    z.object({ name: z.string(), status: z.literal("succeeded"), result: engineResult }),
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

/** The candidates side by side, lowest AIC first; those without one, then failed ones, last. */
function comparison(candidates: Candidates, specs: ReadonlyMap<string, ModelSpecification>) {
  const aics = candidates.flatMap((c) =>
    c.status === "succeeded" && c.fittedModel.aic !== null ? [c.fittedModel.aic] : [],
  );
  const lowest = aics.length === 0 ? null : Math.min(...aics);
  const rows = candidates.map((c): ComparisonRow => {
    const description = describeModel(specs.get(c.name) ?? never(c.name));
    if (c.status === "failed") {
      return {
        name: c.name,
        status: "failed",
        description,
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
      name: c.name,
      status: "succeeded",
      description,
      objectiveFunction,
      aic,
      bic,
      deltaAic: aic === null || lowest === null ? null : aic - lowest,
      estimatedParameters,
      covarianceStep: c.convergence.covarianceStep,
      conditionNumber: c.convergence.conditionNumber,
    };
  });
  const rank = (row: ComparisonRow) => (row.status === "failed" ? 2 : row.aic === null ? 1 : 0);
  return rows.sort((a, b) => rank(a) - rank(b) || (a.aic ?? 0) - (b.aic ?? 0));
}

function never(name: string): never {
  throw new Error(`R answered for a Candidate Model that was not asked for: ${name}.`);
}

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
      const problems = fitProblems(dataset, model, input.blq);
      return problems.length === 0
        ? []
        : [
            `Candidate Model ${name} cannot be fitted to the Dataset:`,
            ...problems.map((p) => `- ${p}`),
          ];
    });
    if (refused.length > 0) throw new Error(refused.join("\n"));

    const units = fitUnits(dataset);
    const requests = input.candidates.map(({ model }) => modelRequest(dataset, model));
    const estimation = fitEstimation(input.estimation, input.seed);
    const raw = await r.call(
      "fit_models",
      {
        data: fitRecords(dataset, requests),
        units,
        blq: input.blq ?? null,
        estimation,
        candidates: input.candidates.map(({ name }, index) => ({ name, ...requests[index] })),
      },
      { timeoutMs: input.timeLimitMinutes * 60_000, ...(signal === undefined ? {} : { signal }) },
    );
    const outcomes = engineOutcomes.parse(raw);
    const specs = new Map(input.candidates.map(({ name, model }) => [name, model]));
    const context: FitContext = {
      basedOn: input.basedOn ?? null,
      datasetFingerprint: fingerprint,
      estimation,
      blq: hasBlqRecords(dataset) ? (input.blq ?? null) : null,
      units,
    };
    const runFiles: RunFile[] = [];
    const candidates: Candidates = outcomes.map((outcome) => {
      if (outcome.status === "failed") return outcome;
      const result: EngineResult = outcome.result;
      runFiles.push(...fitFiles(result, outcome.name));
      const spec = specs.get(outcome.name) ?? never(outcome.name);
      return { name: outcome.name, status: "succeeded", ...fitOutputOf(spec, result, context) };
    });
    const fitted = candidates.filter((c) => c.status === "succeeded");
    if (fitted.length === 0) {
      throw new Error(
        [
          "No Candidate Model could be fitted:",
          ...candidates.map((c) => `- ${c.name}: ${c.status === "failed" ? c.error : ""}`),
        ].join("\n"),
      );
    }
    const table = comparison(candidates, specs);
    const best = table[0];
    const method = input.estimation === "saem" ? "SAEM" : "FOCEi";
    const lowest = best?.aic === null || best === undefined ? "" : `; lowest AIC: ${best.name}`;
    return {
      output: { candidates, comparison: table },
      summary: `${method}: ${String(fitted.length)} of ${String(candidates.length)} Candidate Models fitted${lowest}`,
      datasetFingerprint: fingerprint,
      runFiles,
    };
  },
  // Each candidate's view is fit-model's: aggregates and per-subject
  // parameters under pseudonymous IDs (ADR-0002); record-level predictions
  // stay in the Run's own files.
  agentView: (result) => result,
});
