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
  /** The latest succeeded diagnosis of this Model (its Run id); null when there is none. */
  readonly latestDiagnosis: string | null;
  /** The Models and failed fits derived from this one, oldest first. */
  readonly children: readonly ModelHistoryNode[];
}

/** A node of the tree as it is listed: parents before their children. */
export interface ModelHistoryLine {
  readonly node: ModelHistoryNode;
  /** 0 for a root. */
  readonly depth: number;
  /** The reference of the Model it is listed under; null for a root. */
  readonly parent: string | null;
}

export interface ModelHistory {
  /** Models and failed fits derived from no earlier Model, oldest first. */
  readonly roots: readonly ModelHistoryNode[];
  /** Every Model and failed fit, oldest first. */
  readonly models: readonly ModelHistoryNode[];
  /** The tree depth first, as people read it: each node under the one it was derived from. */
  readonly lines: readonly ModelHistoryLine[];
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
  /** The Tool that diagnoses a Model, named by the Model reference in its input's `model`. */
  readonly diagnosisTool: string;
}

interface Draft {
  readonly reference: string;
  readonly run: string;
  readonly fittedModel: FittedModel | null;
  readonly specification: ModelSpecification | null;
  readonly error: string | null;
  readonly basedOn: string | null;
}

/** The Model reference a Run's input gives in a field, such as `basedOn`; null when it gives none. */
function inputReference(record: RunRecord, field: string): string | null {
  const input: unknown = record.input;
  if (typeof input !== "object" || input === null) return null;
  const parsed = modelReference.safeParse((input as Record<string, unknown>)[field]);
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
        basedOn: inputReference(record, "basedOn"),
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
    basedOn: candidate.basedOn ?? inputReference(record, "basedOn"),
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

  const diagnoses = new Map<string, string>();
  for (const record of ordered) {
    if (record.status !== "succeeded" || record.tool.name !== options.diagnosisTool) continue;
    const model = inputReference(record, "model");
    if (model !== null) diagnoses.set(model, record.id);
  }

  const nodes = new Map<string, ModelHistoryNode>();
  const build = (draft: Draft): ModelHistoryNode => {
    const node: ModelHistoryNode = {
      ...draft,
      status: draft.fittedModel === null ? "failed" : "fitted",
      unknownBasis: unknown.has(draft.reference),
      latestDiagnosis: diagnoses.get(draft.reference) ?? null,
      children: (children.get(draft.reference) ?? []).map(build),
    };
    nodes.set(draft.reference, node);
    return node;
  };
  const tree = roots.map(build);

  return {
    roots: tree,
    lines: depthFirst(tree, 0, null),
    models: all.map((draft) => nodes.get(draft.reference)).filter((node) => node !== undefined),
    selections,
    current: selections.at(-1) ?? null,
  };
}

function depthFirst(
  nodes: readonly ModelHistoryNode[],
  depth: number,
  parent: string | null,
): ModelHistoryLine[] {
  return nodes.flatMap((node) => [
    { node, depth, parent },
    ...depthFirst(node.children, depth + 1, node.reference),
  ]);
}
