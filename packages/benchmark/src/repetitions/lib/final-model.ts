// The Final Model of a repetition: the Project's Current Model when the
// conversation ended, read from the Run records as the Model History reads it,
// with the Specification it was fitted from, its typical values and its
// covariate effects' θ.
import {
  parseModelReference,
  readModelHistory,
  type ModelHistoryNode,
  type ProjectReader,
} from "@pkh/core";
import { z } from "zod";

/** The Specification a fitted Model was fitted from; null for a Custom Model. */
export type FittedSpecification = ModelHistoryNode["specification"];

/** A typical value as the fit reported it. */
export interface FinalEstimate {
  readonly parameter: string;
  /** Null when the fit gave none. */
  readonly estimate: number | null;
  readonly unit: string;
}

/** A covariate effect's θ as the fit reported it. */
export interface FinalCovariateEffect {
  readonly parameter: string;
  readonly column: string;
  readonly form: string;
  /** Null when the fit gave none. */
  readonly estimate: number | null;
}

export interface FinalModel {
  /** Its Model reference, such as 0005 or 0005/combined. */
  readonly reference: string;
  readonly specification: FittedSpecification;
  /** The fit's typical values; none for a Custom Model, whose θ are not named as parameters. */
  readonly estimates: readonly FinalEstimate[];
  /** The fit's covariate effects; none for a Custom Model. */
  readonly covariateEffects: readonly FinalCovariateEffect[];
  /** The fit's AIC; null when it gave none. */
  readonly aic: number | null;
  /** How it was estimated, such as focei: AICs are compared only between fits estimated alike. */
  readonly estimation: string;
}

/**
 * What is read of a fitting Run's output (fit-model's, or each Candidate
 * Model's of fit-models and covariate-search): the typical values and
 * covariate effects, which the Model History does not carry.
 */
const estimates = z.object({
  parameters: z
    .array(z.object({ name: z.string(), estimate: z.number().nullable(), unit: z.string() }))
    .optional(),
  covariateEffects: z
    .array(
      z.object({
        parameter: z.string(),
        column: z.string(),
        form: z.string(),
        estimate: z.number().nullable(),
      }),
    )
    .optional(),
});
const fittingOutput = estimates.extend({
  candidates: z.array(estimates.extend({ name: z.string() })).optional(),
});

/** The Current Model at the end of the repetition; null when no Model was chosen. */
export async function readFinalModel(project: ProjectReader): Promise<FinalModel | null> {
  const history = await readModelHistory(project);
  if (history.current === null) return null;
  const reference = history.current.model;
  const node = history.models.find((model) => model.reference === reference);
  if (node === undefined) return null;
  const specification = node.specification;
  const fit = {
    aic: node.fittedModel?.aic ?? null,
    estimation: node.fittedModel?.estimation.method ?? "unknown",
  };
  if (specification === null) {
    return { reference, specification, estimates: [], covariateEffects: [], ...fit };
  }

  const { candidate } = parseModelReference(reference);
  const output = fittingOutput.safeParse((await project.readRun(node.run)).output).data;
  const fitted =
    candidate === null ? output : output?.candidates?.find((c) => c.name === candidate);
  return {
    reference,
    specification,
    estimates: (fitted?.parameters ?? []).map(({ name, estimate, unit }) => ({
      parameter: name,
      estimate,
      unit,
    })),
    covariateEffects: fitted?.covariateEffects ?? [],
    ...fit,
  };
}
