/**
 * The Model History (D14): the tree of fitted Models in a Project, built from
 * its Run records. Each fitted Model names the Model it was `basedOn`; failed
 * fits are kept in the tree where they were tried; the Current Model is what
 * the latest selection chose. Nothing is stored besides the Runs themselves.
 */
import { z } from "zod";
import type { RunRecord } from "../../project/index.ts";
import {
  formatModelReference,
  modelReference,
  parseModelReference,
  type FittedModel,
} from "./fitted.ts";
import { failedCandidatesIn, fittedModelsIn } from "./runs.ts";
import type { ModelSpecification } from "./specification.ts";

/** What a selection Run records: the Model chosen, the one it replaced and why. */
export const modelSelection = z.object({
  /** The Model chosen as the Current Model. */
  model: modelReference,
  /** The Current Model before this selection; null when there was none. */
  previous: modelReference.nullable(),
  /** Why it was chosen, in the words of whoever chose it. */
  reason: z.string(),
});

export type ModelSelectionRecord = z.output<typeof modelSelection>;

/** A selection, as the Run that made it recorded it. */
export interface ModelSelection {
  /** The selection Run's id. */
  readonly run: string;
  readonly model: string;
  readonly reason: string;
}

/** A fitted Model, or a fit that failed, in the Model History. */
export interface ModelHistoryNode {
  /** "0007", or "0012/two-cmt" for a Candidate Model. */
  readonly reference: string;
  /** The Run that fitted it, or tried to. */
  readonly run: string;
  readonly status: "fitted" | "failed";
  /** Null for a failed fit. */
  readonly fittedModel: FittedModel | null;
  /** The Specification as fitted; null for a Custom Model or a failed fit. */
  readonly specification: ModelSpecification | null;
  /** Why the fit failed; null for a fitted Model. */
  readonly error: string | null;
  /** The Model it was derived from, as recorded. */
  readonly basedOn: string | null;
  /**
   * True when `basedOn` names no earlier fitted Model of this Project (it
   * failed, or does not exist), so the node is shown as a root.
   */
  readonly unknownBasis: boolean;
  /** The Models and failed fits derived from this one, oldest first. */
  readonly children: readonly ModelHistoryNode[];
}

export interface ModelHistory {
  /** Models and failed fits derived from no earlier Model, oldest first. */
  readonly roots: readonly ModelHistoryNode[];
  /** Every Model and failed fit, oldest first. */
  readonly models: readonly ModelHistoryNode[];
  /** Every selection, oldest first. */
  readonly selections: readonly ModelSelection[];
  /** The latest selection; null before any. */
  readonly current: ModelSelection | null;
}

/** Which Runs fit Models and which select one, by their Tools' names. */
export interface ModelHistoryOptions {
  /** Tools that fit Models: a failed Run of one is a failed fit. */
  readonly fittingTools: readonly string[];
  /** The Tool that chooses the Current Model. */
  readonly selectionTool: string;
}

interface Draft {
  readonly reference: string;
  readonly run: string;
  readonly fittedModel: FittedModel | null;
  readonly specification: ModelSpecification | null;
  readonly error: string | null;
  readonly basedOn: string | null;
}

/** The `basedOn` a Run was asked for, when its input names one. */
function requestedBasis(record: RunRecord): string | null {
  const input = record.input;
  if (typeof input !== "object" || input === null || !("basedOn" in input)) return null;
  const parsed = modelReference.safeParse(input.basedOn);
  return parsed.success ? parsed.data : null;
}

function drafts(record: RunRecord, options: ModelHistoryOptions): Draft[] {
  const fitting = options.fittingTools.includes(record.tool.name);
  if (record.status === "failed") {
    if (!fitting) return [];
    const error = record.error?.message ?? record.summary;
    return [
      {
        reference: record.id,
        run: record.id,
        fittedModel: null,
        specification: null,
        error,
        basedOn: requestedBasis(record),
      },
    ];
  }
  const fitted = fittedModelsIn(record).map((model) => ({
    reference: formatModelReference(model.reference),
    run: record.id,
    fittedModel: model.fittedModel,
    specification: model.specification,
    error: null,
    basedOn: model.fittedModel.basedOn,
  }));
  const failed = failedCandidatesIn(record).map((candidate) => ({
    reference: formatModelReference(candidate.reference),
    run: record.id,
    fittedModel: null,
    specification: null,
    error: candidate.error,
    basedOn: requestedBasis(record),
  }));
  // Candidate Models keep the order their Run listed them in.
  const listed = candidateNames(record);
  const position = (draft: Draft) =>
    listed.indexOf(parseModelReference(draft.reference).candidate ?? "");
  return [...fitted, ...failed].sort((a, b) => position(a) - position(b));
}

/** The names of a Run's Candidate Models, in the order its output lists them. */
function candidateNames(record: RunRecord): string[] {
  const parsed = z
    .object({ candidates: z.array(z.object({ name: z.string() })) })
    .safeParse(record.output);
  return parsed.success ? parsed.data.candidates.map((candidate) => candidate.name) : [];
}

function selectionIn(record: RunRecord, options: ModelHistoryOptions): ModelSelection | null {
  if (record.status !== "succeeded" || record.tool.name !== options.selectionTool) return null;
  const parsed = modelSelection.safeParse(record.output);
  if (!parsed.success) return null;
  return { run: record.id, model: parsed.data.model, reason: parsed.data.reason };
}

/** The Model History of a Project, from its Run records (any order; read oldest first). */
export function buildModelHistory(
  runs: readonly RunRecord[],
  options: ModelHistoryOptions,
): ModelHistory {
  const ordered = [...runs].sort((a, b) => Number(a.id) - Number(b.id));
  const all = ordered.flatMap((record) => drafts(record, options));
  const selections = ordered.flatMap((record) => {
    const selection = selectionIn(record, options);
    return selection === null ? [] : [selection];
  });

  // A node's parent is an earlier fitted Model, so the links cannot loop.
  const children = new Map<string, Draft[]>();
  const fittedSoFar = new Set<string>();
  const roots: Draft[] = [];
  const unknown = new Set<string>();
  for (const draft of all) {
    if (draft.basedOn !== null && fittedSoFar.has(draft.basedOn)) {
      children.set(draft.basedOn, [...(children.get(draft.basedOn) ?? []), draft]);
    } else {
      roots.push(draft);
      if (draft.basedOn !== null) unknown.add(draft.reference);
    }
    if (draft.fittedModel !== null) fittedSoFar.add(draft.reference);
  }

  const nodes = new Map<string, ModelHistoryNode>();
  const build = (draft: Draft): ModelHistoryNode => {
    const node: ModelHistoryNode = {
      ...draft,
      status: draft.fittedModel === null ? "failed" : "fitted",
      unknownBasis: unknown.has(draft.reference),
      children: (children.get(draft.reference) ?? []).map(build),
    };
    nodes.set(draft.reference, node);
    return node;
  };
  const tree = roots.map(build);

  return {
    roots: tree,
    models: all.map((draft) => nodes.get(draft.reference)).filter((node) => node !== undefined),
    selections,
    current: selections.at(-1) ?? null,
  };
}
