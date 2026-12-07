/**
 * The Project's Models as the Tools that work on them read them: the Model
 * History from the Run records, and one fitted Model by its reference. The
 * `model` module knows no Tool, so the Tools that fit and select Models are
 * named here.
 */
import {
  buildModelHistory,
  findFittedModel,
  parseModelReference,
  type ModelHistory,
  type ModelInRun,
} from "../../model/index.ts";
import type { ProjectReader, RunRecord } from "../../project/index.ts";

/** The Tools that fit Models (D16, D32): a failed Run of one is a failed fit in the Model History. */
export const FITTING_TOOLS: readonly string[] = [
  "fit-model",
  "fit-custom-model",
  "fit-models",
  "covariate-search",
];

/** The Tool that chooses the Current Model. */
export const SELECTION_TOOL = "select-model";

/** The Tool that diagnoses a Model (M3-2), naming it in its input's `model`. */
export const DIAGNOSIS_TOOL = "diagnose-model";

/** The Model History of these Run records, with its Current Model. */
export function modelHistoryOf(runs: readonly RunRecord[]): ModelHistory {
  return buildModelHistory(runs, {
    fittingTools: FITTING_TOOLS,
    selectionTool: SELECTION_TOOL,
    diagnosisTool: DIAGNOSIS_TOOL,
  });
}

/** The Project's Model History, with its Current Model. */
export async function readModelHistory(project: ProjectReader): Promise<ModelHistory> {
  return modelHistoryOf(await project.listRuns());
}

/** The fitted Model a reference such as "0007" or "0012/two-cmt" names, or an error saying why there is none. */
export async function readFittedModel(
  project: ProjectReader,
  reference: string,
): Promise<ModelInRun> {
  const parsed = parseModelReference(reference);
  return findFittedModel(await project.readRun(parsed.run), parsed);
}
