/**
 * What every fitted Model carries in its Run's output, built with this schema
 * by each fitting Tool (fit-model, fit-custom-model, and later fit-models),
 * so that diagnostics, comparison and the Model History can read any of them
 * without knowing which Tool fitted it. Aggregates only (ADR-0002).
 */
import { z } from "zod";

/** How a Model's parameters are estimated: FOCEi (default) or SAEM with a recorded seed. */
export const ESTIMATION_METHODS = ["focei", "saem"] as const;
export type EstimationMethod = (typeof ESTIMATION_METHODS)[number];

/**
 * How records below the limit of quantification enter the fit: dropped (M1)
 * or censored in the likelihood (M3).
 */
export const BLQ_HANDLING = ["drop", "censored"] as const;
export type BlqHandling = (typeof BLQ_HANDLING)[number];

/** A fitted Model: a fitting Run, or one Candidate Model of a Run ("0012/two-cmt"). */
export interface ModelReference {
  readonly run: string;
  readonly candidate: string | null;
}

/** A Candidate Model's name: lower-case letters, digits and hyphens, starting with a letter. */
const CANDIDATE = "[a-z][a-z0-9-]*";

const REFERENCE = new RegExp(`^(\\d{4,})(?:/(${CANDIDATE}))?$`);

/** A Candidate Model's name, as it appears in its reference ("two-cmt" in 0012/two-cmt). */
export const candidateName = z
  .string()
  .regex(
    new RegExp(`^${CANDIDATE}$`),
    "Name a Candidate Model with lower-case letters, digits and hyphens, starting with a letter, such as two-cmt.",
  );

/** Read "0007" or "0012/two-cmt". */
export function parseModelReference(text: string): ModelReference {
  const match = REFERENCE.exec(text);
  if (match?.[1] === undefined) {
    throw new Error(
      `"${text}" is not a Model reference: give the fitting Run's id, such as 0007, or a Run and a Candidate Model, such as 0012/two-cmt.`,
    );
  }
  return { run: match[1], candidate: match[2] ?? null };
}

export function formatModelReference(reference: ModelReference): string {
  return reference.candidate === null ? reference.run : `${reference.run}/${reference.candidate}`;
}

/** A Model reference as Tool input: "0007" or "0012/two-cmt". */
export const modelReference = z
  .string()
  .regex(
    REFERENCE,
    "Give a fitting Run's id, such as 0007, or a Run and a Candidate Model, such as 0012/two-cmt.",
  );

/**
 * A Model reference as a Run records the Model another was derived from: a
 * full reference, or a Candidate Model's name alone, naming one of the same
 * Run.
 */
export const sameRunReference = z.union([modelReference, candidateName]);

/** The full reference of a Model named in a Run's record: a name alone is one of that Run's Candidate Models. */
export function resolveInRun(run: string, reference: string): string {
  return candidateName.safeParse(reference).success ? `${run}/${reference}` : reference;
}

export const fittedModel = z.object({
  /** The Specification's label, if it had one. */
  label: z.string().nullable(),
  /** The Model in words. */
  description: z.string(),
  /** True for a Custom Model, written in the engine's own language (D16): always flagged. */
  custom: z.boolean(),
  /** A Custom Model's text as it was given (ADR-0007); absent for a Model Specification. */
  code: z.string().optional(),
  /**
   * The Model this one was derived from, as a Model reference, or as a
   * Candidate Model's name alone for one of the same Run (whose id a Tool
   * does not know while it runs). Reading a Run resolves the name to
   * <run>/<name> (fittedModelsIn), so readers see full references.
   */
  basedOn: sameRunReference.nullable(),
  /** The Dataset it was fitted to: Models fitted to different Datasets cannot be compared. */
  datasetFingerprint: z.string(),
  estimation: z.object({
    method: z.enum(ESTIMATION_METHODS),
    /** SAEM's random seed; null for FOCEi. */
    seed: z.number().int().nullable(),
  }),
  /** How BLQ records were handled; null when the Dataset has none. */
  blq: z.enum(BLQ_HANDLING).nullable(),
  /** −2 log-likelihood (nlmixr2's objective function value); null if the fit gave none. */
  objectiveFunction: z.number().nullable(),
  aic: z.number().nullable(),
  bic: z.number().nullable(),
  /** Fixed effects, variances and residual error parameters that were estimated, not fixed. */
  estimatedParameters: z.number().int(),
  subjects: z.number().int(),
  /** Observation records the fit used. */
  observations: z.number().int(),
});

export type FittedModel = z.output<typeof fittedModel>;
