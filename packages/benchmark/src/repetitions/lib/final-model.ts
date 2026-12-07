// The final Model of a repetition: the Project's Current Model when the
// conversation ended, read from the Run records as the Model History reads it,
// with the Specification it was fitted from and its typical values.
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

export interface FinalModel {
  /** Its Model reference, such as 0005 or 0005/combined. */
  readonly reference: string;
  readonly specification: FittedSpecification;
  /** The fit's typical values; none for a Custom Model, whose θ are not named as parameters. */
  readonly estimates: readonly FinalEstimate[];
}

/** What is read of a fitting Run's output: one fit's typical values, or each Candidate Model's. */
const typicalValues = z.array(
  z.object({ name: z.string(), estimate: z.number().nullable(), unit: z.string() }),
);
const fittingOutput = z.object({
  parameters: typicalValues.optional(),
  candidates: z
    .array(z.object({ name: z.string(), parameters: typicalValues.optional() }))
    .optional(),
});

/** The Current Model at the end of the repetition; null when no Model was chosen. */
export async function readFinalModel(project: ProjectReader): Promise<FinalModel | null> {
  const history = await readModelHistory(project);
  if (history.current === null) return null;
  const reference = history.current.model;
  const node = history.models.find((model) => model.reference === reference);
  if (node === undefined) return null;
  const specification = node.specification;
  if (specification === null) return { reference, specification, estimates: [] };

  const { candidate } = parseModelReference(reference);
  const output = fittingOutput.safeParse((await project.readRun(node.run)).output);
  const values =
    candidate === null
      ? output.data?.parameters
      : output.data?.candidates?.find((c) => c.name === candidate)?.parameters;
  return {
    reference,
    specification,
    estimates: (values ?? []).map(({ name, estimate, unit }) => ({
      parameter: name,
      estimate,
      unit,
    })),
  };
}
