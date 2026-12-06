/**
 * The compare-models Tool (D14): two fitted Models side by side, with the
 * change in objective function, AIC, BIC and estimated parameters, and the
 * likelihood-ratio test when one equals the other plus covariate effects.
 * Every difference and the p-value are computed in R (ADR-0001); `model`
 * decides symbolically whether the Models are nested.
 */
import { z } from "zod";
import {
  COVARIATE_FORMS,
  covariateNesting,
  formatModelReference,
  MODEL_PARAMETERS,
  modelReference,
  type ModelInRun,
} from "../../model/index.ts";
import { defineTool } from "../../tool/index.ts";
import { readFittedModel } from "./models.ts";

const input = z
  .object({
    first: modelReference.describe("The first Model, such as 0004 or 0012/two-cmt."),
    second: modelReference.describe(
      "The second Model. Changes are reported as second minus first.",
    ),
  })
  .strict();

const value = z.number().nullable();

const modelSummary = z.object({
  reference: z.string(),
  label: z.string().nullable(),
  description: z.string(),
  custom: z.boolean(),
  objectiveFunction: value,
  aic: value,
  bic: value,
  estimatedParameters: z.number().int(),
});

const engineResult = z.object({
  change: z.object({
    objectiveFunction: value,
    aic: value,
    bic: value,
    estimatedParameters: z.number().int(),
  }),
  likelihoodRatio: z
    .object({ statistic: z.number(), degreesOfFreedom: z.number().int(), pValue: z.number() })
    .nullable(),
});

const output = z.object({
  first: modelSummary,
  second: modelSummary,
  /** Second minus first; null where either Model has no value. */
  change: engineResult.shape.change,
  /**
   * Present when one Model equals the other plus covariate effects: which is
   * reduced, the effects the full one adds, and the likelihood-ratio test
   * (null when either fit gave no objective function). Null when the Models
   * are not known to be nested.
   */
  nesting: z
    .object({
      reduced: z.string(),
      full: z.string(),
      addedEffects: z.array(
        z.object({
          parameter: z.enum(MODEL_PARAMETERS),
          column: z.string(),
          form: z.enum(COVARIATE_FORMS),
        }),
      ),
      degreesOfFreedom: z.number().int(),
      likelihoodRatio: engineResult.shape.likelihoodRatio,
    })
    .nullable(),
});

/** The output of the compare-models Tool. */
export type CompareModelsOutput = z.output<typeof output>;

const METHODS = { focei: "FOCEi", saem: "SAEM" } as const;

/** Why the two Models' objective functions cannot be compared; empty when they can. */
function incomparable(first: ModelInRun, second: ModelInRun): string[] {
  const a = first.fittedModel;
  const b = second.fittedModel;
  const problems: string[] = [];
  if (a.datasetFingerprint !== b.datasetFingerprint) {
    problems.push("they were fitted to different Datasets (it was imported again in between)");
  }
  if (a.estimation.method !== b.estimation.method) {
    problems.push(
      `they were estimated with different methods (${METHODS[a.estimation.method]} and ${METHODS[b.estimation.method]})`,
    );
  }
  if (a.blq !== b.blq) {
    const handling = (blq: typeof a.blq) => (blq === null ? "none" : blq);
    problems.push(
      `they handled BLQ records differently (${handling(a.blq)} and ${handling(b.blq)})`,
    );
  }
  return problems;
}

function summarise(model: ModelInRun): z.output<typeof modelSummary> {
  const fitted = model.fittedModel;
  return {
    reference: formatModelReference(model.reference),
    label: fitted.label,
    description: fitted.description,
    custom: fitted.custom,
    objectiveFunction: fitted.objectiveFunction,
    aic: fitted.aic,
    bic: fitted.bic,
    estimatedParameters: fitted.estimatedParameters,
  };
}

function nestingOf(first: ModelInRun, second: ModelInRun) {
  if (first.specification === null || second.specification === null) return null;
  return covariateNesting(
    {
      specification: first.specification,
      estimatedParameters: first.fittedModel.estimatedParameters,
    },
    {
      specification: second.specification,
      estimatedParameters: second.fittedModel.estimatedParameters,
    },
  );
}

/** One line for people: "Model 0006 against 0004: OFV change -12.34 (1 df, p = 0.00044)". */
function summaryLine(
  first: string,
  second: string,
  change: z.output<typeof engineResult>,
  nested: boolean,
): string {
  const ofv = change.change.objectiveFunction;
  const delta = ofv === null ? "no OFV to compare" : `OFV change ${ofv.toFixed(2)}`;
  const test = change.likelihoodRatio;
  const detail =
    test !== null
      ? ` (${String(test.degreesOfFreedom)} df, p = ${test.pValue.toPrecision(2)})`
      : nested
        ? ""
        : ", not known to be nested";
  return `Model ${second} against ${first}: ${delta}${detail}`;
}

export const compareModels = defineTool({
  name: "compare-models",
  description:
    "Compare two fitted Models of the Project, by Model reference: the change (second minus first) in objective function (OFV), AIC, BIC and the number of estimated parameters. When one Model equals the other plus covariate effects, also the likelihood-ratio test: its statistic, degrees of freedom and p-value. Other pairs are reported as not known to be nested, with no p-value. Refuses Models fitted to different Datasets, with different estimation methods or with different BLQ handling, whose objective functions cannot be compared.",
  version: "0.1.0",
  input,
  output,
  async execute(input, { project, r, signal }) {
    if (input.first === input.second) {
      throw new Error("Give two different Models to compare.");
    }
    const first = await readFittedModel(project, input.first);
    const second = await readFittedModel(project, input.second);
    const problems = incomparable(first, second);
    if (problems.length > 0) {
      throw new Error(
        `Models ${input.first} and ${input.second} cannot be compared: ${problems.join("; ")}, so their objective functions are not on the same scale.`,
      );
    }

    const nesting = nestingOf(first, second);
    const counts = (model: ModelInRun) => {
      const { objectiveFunction, aic, bic, estimatedParameters } = model.fittedModel;
      return { objectiveFunction, aic, bic, estimatedParameters };
    };
    const result = engineResult.parse(
      await r.call(
        "compare_models",
        {
          first: counts(first),
          second: counts(second),
          nesting:
            nesting === null
              ? null
              : { reduced: nesting.reduced, degreesOfFreedom: nesting.degreesOfFreedom },
        },
        signal === undefined ? {} : { signal },
      ),
    );

    const [reduced, full] = nesting?.reduced === "second" ? [second, first] : [first, second];
    return {
      output: {
        first: summarise(first),
        second: summarise(second),
        change: result.change,
        nesting:
          nesting === null
            ? null
            : {
                reduced: formatModelReference(reduced.reference),
                full: formatModelReference(full.reference),
                addedEffects: nesting.added.map(({ parameter, column, form }) => ({
                  parameter,
                  column,
                  form,
                })),
                degreesOfFreedom: nesting.degreesOfFreedom,
                likelihoodRatio: result.likelihoodRatio,
              },
      },
      summary: summaryLine(input.first, input.second, result, nesting !== null),
      datasetFingerprint: first.fittedModel.datasetFingerprint,
    };
  },
  // Model-level values only: no record of the Dataset (ADR-0002).
  agentView: (result) => result,
});
