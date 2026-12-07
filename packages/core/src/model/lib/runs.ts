/**
 * The fitted Models a Run holds, read from its record whatever Tool fitted
 * them: a fit's output carries a `fittedModel` (fit-model, fit-custom-model);
 * a fit of Candidate Models carries `candidates`, each named, succeeded with
 * its own `fittedModel` or failed with an error (fit-models). A Model's files
 * are the Run's own files, in the Run's folder for a fit and in a folder
 * named after the candidate for a Candidate Model. Diagnostics, comparison,
 * selection and the Model History resolve Model references only here.
 */
import { z } from "zod";
import { PROJECT_LAYOUT, type RunRecord } from "../../project/index.ts";
import {
  candidateName,
  fittedModel,
  formatModelReference,
  resolveInRun,
  sameRunReference,
  type FittedModel,
  type ModelReference,
} from "./fitted.ts";
import { modelSpecification, type ModelSpecification } from "./specification.ts";

/** The Run's own files every fit keeps (see docs/ARCHITECTURE.md, "What milestone 3 adds"). */
export const MODEL_FILES = {
  /** The fitted Model as nlmixr2 code with its final estimates. */
  model: "model.R",
  /** Each record's PRED, IPRED, CWRES and IWRES. */
  predictions: "predictions.csv",
  /** The covariance matrix of the estimated θ; absent when the covariance step failed. */
  covariance: "covariance.csv",
} as const;

/** One fitted Model of a Run, as diagnostics, comparison and the Model History read it. */
export interface ModelInRun {
  readonly reference: ModelReference;
  readonly fittedModel: FittedModel;
  /** The Specification as fitted (initial values filled in); null for a Custom Model. */
  readonly specification: ModelSpecification | null;
  /** Project-relative paths of the Model's files, null for a file the Run did not keep. */
  readonly files: { readonly [K in keyof typeof MODEL_FILES]: string | null };
  /** The units the Model was fitted in (concentration = amount / volume); null when the Run's output does not state them. */
  readonly units: ModelUnits | null;
}

/** The units a Model was fitted in, as its fitting Run's output states them. */
export interface ModelUnits {
  readonly time: string;
  readonly concentration: string;
  /** The dose basis: doses in this unit give concentrations in `concentration`. */
  readonly amount: string;
}

/** A Candidate Model that failed to fit while the Run's others succeeded. */
export interface FailedCandidate {
  readonly reference: ModelReference;
  readonly error: string;
  /**
   * The Model it was to be derived from, when the Run records one for it
   * (a covariate search's do), as a full reference; null when it does not,
   * and the Run's input then says.
   */
  readonly basedOn: string | null;
}

/** A Custom Model's output has no Specification, or a null one. */
const fit = z.object({
  fittedModel,
  specification: modelSpecification.nullish(),
  units: z.object({ time: z.string(), concentration: z.string(), amount: z.string() }).optional(),
});

const candidate = z.discriminatedUnion("status", [
  fit.extend({ name: candidateName, status: z.literal("succeeded") }),
  z.object({
    name: candidateName,
    status: z.literal("failed"),
    error: z.string(),
    basedOn: sameRunReference.nullish(),
  }),
]);

const fittingOutput = z.union([fit, z.object({ candidates: z.array(candidate) })]);

type FittingOutput = z.output<typeof fittingOutput>;

/** The Run's output as a fitting Tool's, or null when it fitted nothing. */
function fittingOutputOf(record: RunRecord): FittingOutput | null {
  if (record.status !== "succeeded") return null;
  const parsed = fittingOutput.safeParse(record.output);
  return parsed.success ? parsed.data : null;
}

function runModel(
  record: RunRecord,
  candidateName: string | null,
  found: z.output<typeof fit>,
): ModelInRun {
  const folder = [
    PROJECT_LAYOUT.runs,
    record.id,
    ...(candidateName === null ? [] : [candidateName]),
  ].join("/");
  const kept = (name: string) => {
    const path = `${folder}/${name}`;
    return record.runFiles.includes(path) ? path : null;
  };
  const { basedOn } = found.fittedModel;
  return {
    reference: { run: record.id, candidate: candidateName },
    fittedModel: {
      ...found.fittedModel,
      basedOn: basedOn === null ? null : resolveInRun(record.id, basedOn),
    },
    specification: found.specification ?? null,
    files: {
      model: kept(MODEL_FILES.model),
      predictions: kept(MODEL_FILES.predictions),
      covariance: kept(MODEL_FILES.covariance),
    },
    units: found.units ?? null,
  };
}

/** Every fitted Model a Run holds: none, its one fit, or each succeeded Candidate Model. */
export function fittedModelsIn(record: RunRecord): ModelInRun[] {
  const output = fittingOutputOf(record);
  if (output === null) return [];
  if ("fittedModel" in output) return [runModel(record, null, output)];
  return output.candidates.flatMap((c) =>
    c.status === "succeeded" ? [runModel(record, c.name, c)] : [],
  );
}

/** The Candidate Models of a Run that failed to fit. */
export function failedCandidatesIn(record: RunRecord): FailedCandidate[] {
  const output = fittingOutputOf(record);
  if (output === null || "fittedModel" in output) return [];
  return output.candidates.flatMap((c) =>
    c.status === "failed"
      ? [
          {
            reference: { run: record.id, candidate: c.name },
            error: c.error,
            basedOn: c.basedOn == null ? null : resolveInRun(record.id, c.basedOn),
          },
        ]
      : [],
  );
}

/** "a", "a and b", "a, b and c". */
function inWords(names: readonly string[]): string {
  return names.length <= 1
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] ?? ""}`;
}

/**
 * The fitted Model a reference names, from the record of the Run it names,
 * or an error that says why there is none.
 */
export function findFittedModel(record: RunRecord, reference: ModelReference): ModelInRun {
  const text = formatModelReference(reference);
  if (record.id !== reference.run) {
    throw new Error(`The Run given for ${text} is Run ${record.id}, not ${reference.run}.`);
  }
  if (record.status !== "succeeded") {
    throw new Error(`Run ${record.id} failed, so it holds no fitted Model.`);
  }
  const output = fittingOutputOf(record);
  if (output === null) {
    throw new Error(`Run ${record.id} (${record.tool.name}) did not fit a Model.`);
  }
  if ("fittedModel" in output) {
    if (reference.candidate !== null) {
      throw new Error(
        `Run ${record.id} fitted one Model, not Candidate Models: refer to it as ${record.id}.`,
      );
    }
    return runModel(record, null, output);
  }
  const names = output.candidates.map((c) => c.name);
  if (reference.candidate === null) {
    throw new Error(
      `Run ${record.id} fitted Candidate Models: name one, such as ${record.id}/${names[0] ?? "<candidate>"}.`,
    );
  }
  const found = output.candidates.find((c) => c.name === reference.candidate);
  if (found === undefined) {
    throw new Error(
      `Run ${record.id} has no Candidate Model ${reference.candidate}: its candidates are ${inWords(names)}.`,
    );
  }
  if (found.status === "failed") {
    throw new Error(`Candidate Model ${text} failed: ${found.error}`);
  }
  return runModel(record, found.name, found);
}

/**
 * A fitted Model's own part of its Run's output, as recorded: the output of
 * a Run that fitted one Model, or the Candidate Model's entry. Checked as
 * `findFittedModel` checks the reference; what the part holds beyond the
 * `FittedModel` is the fitting Tool's to read.
 */
export function fittedModelOutput(record: RunRecord, reference: ModelReference): unknown {
  findFittedModel(record, reference);
  if (reference.candidate === null) return record.output;
  const { candidates } = record.output as { readonly candidates: readonly { name: string }[] };
  return candidates.find((c) => c.name === reference.candidate);
}
