/**
 * The select-model Tool (D14, D32): makes a fitted Model the Project's
 * Current Model, with the reason it was chosen. Choosing an earlier Model is
 * how the Model History is rolled back: nothing is deleted and git history is
 * never rewritten; the Run records the choice and writes models/current.json
 * for people and other programs. Destructive, so the harness asks the user
 * first in every Permission Mode.
 */
import { z } from "zod";
import { formatModelReference, modelReference, modelSelection } from "../../model/index.ts";
import { PROJECT_LAYOUT } from "../../project/index.ts";
import { defineTool } from "../../tool/index.ts";
import { readFittedModel, readModelHistory, SELECTION_TOOL } from "./models.ts";

/** Where the Current Model is written for people and other programs. */
export const CURRENT_MODEL_FILE = `${PROJECT_LAYOUT.models}/current.json`;

const input = z
  .object({
    model: modelReference.describe(
      "The fitted Model to make the Current Model, such as 0007 or 0012/two-cmt.",
    ),
    reason: z
      .string()
      .trim()
      .min(1, "Say why this Model is chosen.")
      .max(2000)
      .describe("Why this Model is chosen, in words, recorded with the choice."),
  })
  .strict();

const output = modelSelection.extend({
  /** The chosen Model's label and description, for people. */
  label: z.string().nullable(),
  description: z.string(),
});

/** The output of the select-model Tool. */
export type SelectModelOutput = z.output<typeof output>;

export const selectModel = defineTool({
  name: SELECTION_TOOL,
  description:
    "Make a fitted Model the Project's Current Model, with the reason it is chosen: the Model later work builds on, reports describe and the Project State names. Choosing an earlier Model rolls the Model History back without deleting anything. Writes models/current.json. The user is always asked first.",
  version: "0.1.0",
  confirmation: "destructive",
  input,
  output,
  async execute(input, { project }) {
    const model = await readFittedModel(project, input.model);
    const reference = formatModelReference(model.reference);
    const previous = (await readModelHistory(project)).current?.model ?? null;
    const { label, description } = model.fittedModel;
    const selection = { model: reference, previous, reason: input.reason };
    const file = { format: 1, ...selection, label };
    return {
      output: { ...selection, label, description },
      summary:
        previous === null
          ? `Model ${reference} is the Current Model`
          : previous === reference
            ? `Model ${reference} stays the Current Model, for a new reason`
            : `Model ${reference} is the Current Model, replacing ${previous}`,
      files: [{ path: CURRENT_MODEL_FILE, content: `${JSON.stringify(file, null, 2)}\n` }],
    };
  },
  agentView: (result) => result,
});
