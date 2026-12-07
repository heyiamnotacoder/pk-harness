/**
 * ADR-0007's check of Custom Model code, run in R: whether the text passes,
 * and which of the Dataset's covariate columns it names. Every Tool that
 * takes Custom Model code, or rebuilds a fitted Model from its model.R, asks
 * through here.
 */
import { z } from "zod";
import { covariateColumns, type Dataset } from "../../dataset/index.ts";
import type { ToolContext } from "../../tool/index.ts";

const customModelCheck = z.object({
  /** Every refusal with its line and reason, as one message; null when the text passed. */
  refused: z.string().nullable(),
  /** The Dataset's covariate columns the model names. */
  columns: z.array(z.string()),
});

/** The outcome of the Custom Model check. */
export type CustomModelCheck = z.output<typeof customModelCheck>;

/** Check Custom Model code against the Dataset's covariate columns, without running it. */
export async function checkCustomModel(
  r: ToolContext["r"],
  code: string,
  dataset: Dataset,
): Promise<CustomModelCheck> {
  return customModelCheck.parse(
    await r.call("check_custom_model", { code, columns: covariateColumns(dataset) }),
  );
}
