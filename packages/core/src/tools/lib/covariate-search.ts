/**
 * The covariate-search Tool (M6-1, D41): stepwise covariate modelling from a
 * fitted base Model, as one Run. Forward inclusion adds the listed effect
 * with the lowest likelihood-ratio p-value while it is below `forward`;
 * backward elimination then removes the effect whose removal has the highest
 * p-value while it is at least `backward` (covariate-steps.ts). Every Model
 * is fitted as the base Model was (estimation method, seed, BLQ handling),
 * each step's in parallel by R's fit_models, and R computes every test.
 * Every Model the search fits is a Candidate Model of the Run, derived from
 * the Model its step started from, so the whole search is in the Model
 * History; the search does not choose the Current Model. The user approves
 * every call the Agent makes, from its preview (M6-2): the base Model, each
 * effect with its reason, and the most Models the search can fit.
 */
import { z } from "zod";
import {
  candidateName,
  covariateEffect,
  fittedModelOutput,
  formatModelReference,
  modelReference,
  sameRunReference,
  withCovariateEffects,
  type CovariateEffect,
  type ModelEstimates,
  type ModelInRun,
  type ModelSpecification,
} from "../../model/index.ts";
import { defineTool } from "../../tool/index.ts";
import { fitProblems, fitRecords, modelRequest, type FittingSettings } from "./fit-request.ts";
import {
  engineResult,
  estimatesOf,
  fitContextOf,
  fitFiles,
  fitOutput,
  fitOutputOf,
  type FitContext,
  type FitOutput,
} from "./fit-result.ts";
import {
  effectName,
  maximumFits,
  searchCovariates,
  type FitRequest,
  type SearchFit,
  type SearchModel,
} from "./covariate-steps.ts";
import { readFittedModel } from "./models.ts";
import { readProjectDataset } from "./project-dataset.ts";
import type { ProjectReader, RunFile } from "../../project/index.ts";
import type { Dataset } from "../../dataset/index.ts";

/** Effects in one search: each forward step fits every effect not yet in. */
const MAX_EFFECTS = 24;

const effectToTest = covariateEffect
  .extend({
    reason: z
      .string()
      .min(1)
      .max(1000)
      .optional()
      .describe("Why this effect is tested (physiology, literature), recorded with the search."),
  })
  .strict();

const input = z
  .object({
    basedOn: modelReference.describe(
      "The fitted Model the search starts from, such as 0007 or 0012/two-cmt: a Model Specification (not a Custom Model) fitted to the Project's current Dataset. Its own covariate effects are kept and never tested.",
    ),
    effects: z
      .array(effectToTest)
      .min(1)
      .max(MAX_EFFECTS)
      .describe(
        `The covariate effects to test, 1 to ${String(MAX_EFFECTS)}, each as a Model Specification writes one (parameter, column, form, optional reference and initial value), with an optional reason. At most one effect of a column on a parameter; none fixed.`,
      ),
    forward: z
      .number()
      .gt(0)
      .lt(1)
      .default(0.05)
      .describe("Forward inclusion adds an effect while its p-value is below this. Default: 0.05."),
    backward: z
      .number()
      .gt(0)
      .lt(1)
      .default(0.01)
      .describe(
        "Backward elimination keeps an effect while its removal's p-value is below this. Default: 0.01; at most `forward`.",
      ),
    timeLimitMinutes: z
      .number()
      .positive()
      .max(24 * 60)
      .default(240)
      .describe("Stop the search if it runs longer than this. Default: 240 minutes."),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.backward > value.forward) {
      ctx.addIssue({
        code: "custom",
        path: ["backward"],
        message:
          "The backward level is at most the forward one: removing an effect is judged at least as strictly as adding it.",
      });
    }
    const seen = new Set<string>();
    value.effects.forEach((effect, index) => {
      const name = effectName(effect);
      if (seen.has(name)) {
        ctx.addIssue({
          code: "custom",
          path: ["effects", index],
          message: `${name} is listed more than once: test one form of a column on a parameter.`,
        });
      }
      seen.add(name);
      if (effect.fixed === true) {
        ctx.addIssue({
          code: "custom",
          path: ["effects", index, "fixed"],
          message: "An effect to test is estimated, not fixed.",
        });
      }
    });
  });

type SearchInput = z.output<typeof input>;

const effectSummary = covariateEffect.pick({ parameter: true, column: true, form: true });

const likelihoodRatio = z
  .object({ statistic: z.number(), degreesOfFreedom: z.number().int(), pValue: z.number() })
  .nullable();

/**
 * A Model of the search: the base Model's reference, or a Candidate Model of
 * this Run by its name alone (its reference is <run>/<name>), since a Tool
 * does not know its Run's id while it runs.
 */
const searchModel = sameRunReference;

const step = z.object({
  direction: z.enum(["forward", "backward"]),
  /** 1, 2, ... within its direction. */
  number: z.number().int(),
  /** The Model the step started from. */
  from: searchModel,
  tests: z.array(
    z.object({
      /** The effect added (forward) or removed (backward), by its position in `effects`. */
      effect: z.number().int(),
      /** "CL~WT". */
      name: z.string(),
      /** The Model with the effect added or removed. */
      model: searchModel,
      /** Fitted by an earlier step and not again. */
      reused: z.boolean(),
      objectiveFunction: z.number().nullable(),
      /** Of the reduced Model against the full one, computed in R; null without a test. */
      likelihoodRatio,
      /** Why there is no test: the fit failed, or gave no objective function. */
      error: z.string().nullable(),
    }),
  ),
  /** The effect added or removed, by its position in `effects`; null ends the direction. */
  chosen: z.number().int().nullable(),
  /** The Model the step ended with. */
  result: searchModel,
});

const candidate = z.discriminatedUnion("status", [
  fitOutput.extend({ name: candidateName, status: z.literal("succeeded") }),
  z.object({
    name: candidateName,
    status: z.literal("failed"),
    error: z.string(),
    /** The Model it was to be derived from. */
    basedOn: searchModel,
  }),
]);

const output = z.object({
  /** The base Model's reference. */
  basedOn: modelReference,
  forward: z.number(),
  backward: z.number(),
  /** The effects tested, as given, with their reasons. */
  effects: z.array(effectToTest),
  steps: z.array(step),
  /**
   * The Model the search ends with: the base Model's reference when no
   * effect was kept, else the name of a Candidate Model of this Run.
   */
  selected: searchModel,
  /** The tested effects the selected Model holds, in the order listed. */
  selectedEffects: z.array(effectSummary),
  /**
   * Every Model the search fitted or tried, in the order fitted, as
   * fit-models gives Candidate Models; `fittedModel.basedOn` names a Model
   * of this Run by name alone.
   */
  candidates: z.array(candidate),
});

/** The output of the covariate-search Tool. */
export type CovariateSearchOutput = z.output<typeof output>;

/**
 * What a search would do, for the user to approve: the base Model, the
 * effects with their reasons and the levels, as the input gives them, and
 * the most Models the search can fit. No Dataset value (ADR-0002).
 */
const preview = z.object({
  basedOn: modelReference,
  base: z.object({
    label: z.string().nullable(),
    estimation: z.string(),
    objectiveFunction: z.number().nullable(),
    /** Its own covariate effects, kept and never tested. */
    covariates: z.array(effectSummary),
  }),
  effects: z.array(effectToTest),
  forward: z.number(),
  backward: z.number(),
  timeLimitMinutes: z.number(),
  /** The most Models the search can fit, the base Model not counted: an upper bound. */
  maximumFits: z.number().int(),
  /** What stops the search from running; empty when it would run. */
  blockers: z.array(z.string()),
});

/** The preview of a covariate-search call. */
export type CovariateSearchPreview = z.output<typeof preview>;

/** The base Model, if a search can start from it, with what stops it otherwise. */
function baseProblems(base: ModelInRun, reference: string, fingerprint: string): string[] {
  if (base.specification === null) {
    return [
      `Model ${reference} is a Custom Model: a covariate search adds effects to a Model Specification.`,
    ];
  }
  if (base.fittedModel.datasetFingerprint !== fingerprint) {
    return [
      `Model ${reference} was fitted to another Dataset (it was imported again since): fit the base Model to this one first.`,
    ];
  }
  return [];
}

/** The listed effects without their reasons, as a Specification holds them. */
function asEffects(effects: readonly z.output<typeof effectToTest>[]): CovariateEffect[] {
  return effects.map((effect) =>
    covariateEffect.parse(
      Object.fromEntries(Object.entries(effect).filter(([key]) => key !== "reason")),
    ),
  );
}

/** The Specification with every listed effect, or why it cannot hold them. */
function withAll(
  spec: ModelSpecification,
  effects: readonly CovariateEffect[],
): { spec: ModelSpecification | null; problems: string[] } {
  const own = new Set((spec.covariates ?? []).map(effectName));
  const already = effects.filter((effect) => own.has(effectName(effect)));
  if (already.length > 0) {
    return {
      spec: null,
      problems: already.map(
        (effect) =>
          `The base Model already has an effect ${effectName(effect)}: its own effects are kept, not tested.`,
      ),
    };
  }
  try {
    return { spec: withCovariateEffects(spec, effects), problems: [] };
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    return {
      spec: null,
      problems: error.issues.map((issue) =>
        issue.path[0] === "covariates" && typeof issue.path[1] === "number"
          ? `effects.${String(issue.path[1] - (spec.covariates ?? []).length)}: ${issue.message}`
          : issue.message,
      ),
    };
  }
}

/** The outcomes R gives for one step's Models, in order (fit_models in r/R/candidates.R). */
const engineOutcomes = z.array(
  z.discriminatedUnion("status", [
    z.object({ name: z.string(), status: z.literal("succeeded"), result: engineResult }),
    z.object({ name: z.string(), status: z.literal("failed"), error: z.string() }),
  ]),
);

const engineTests = z.array(likelihoodRatio);

/**
 * The infusion duration the base Model was fitted with, from its Run's
 * input: every fitting Tool takes it there, and the FittedModel does not
 * record it. Undefined when it was given none.
 */
async function baseInfusionDuration(
  project: ProjectReader,
  base: ModelInRun,
): Promise<number | undefined> {
  const parsed = z
    .object({ infusionDuration: z.number().optional() })
    .safeParse((await project.readRun(base.reference.run)).input);
  return parsed.success ? parsed.data.infusionDuration : undefined;
}

/**
 * A search as read from the Project: the base Model, and either what the
 * search fits from or why it cannot run.
 */
type SearchPlan = { readonly base: ModelInRun } & (
  | {
      readonly ready: true;
      readonly dataset: Dataset;
      readonly fingerprint: string;
      /** The base Model's Specification as fitted. */
      readonly baseSpec: ModelSpecification;
      /** The base Specification with every listed effect, whose records every fit reads. */
      readonly fullSpec: ModelSpecification;
      /** The listed effects as a Specification holds them. */
      readonly effects: readonly CovariateEffect[];
      readonly settings: FittingSettings;
    }
  | {
      readonly ready: false;
      /** Why the search cannot run. */
      readonly problems: readonly string[];
    }
);

/**
 * Read the base Model and the Dataset, and check the search against them,
 * before anything is fitted. Throws when the Project has no Dataset or the
 * base Model cannot be read.
 */
async function planSearch(project: ProjectReader, input: SearchInput): Promise<SearchPlan> {
  const { dataset, fingerprint } = await readProjectDataset(project);
  const base = await readFittedModel(project, input.basedOn);
  const effects = asEffects(input.effects);
  // Every Model is fitted as the base Model was.
  const { estimation, blq } = base.fittedModel;
  const settings: FittingSettings = {
    estimation: estimation.method,
    seed: estimation.seed ?? undefined,
    blq: blq ?? undefined,
    infusionDuration: await baseInfusionDuration(project, base),
    timeLimitMinutes: input.timeLimitMinutes,
  };
  const refused = baseProblems(base, input.basedOn, fingerprint);
  const baseSpec = base.specification;
  if (refused.length > 0 || baseSpec === null) return { base, ready: false, problems: refused };
  const added = withAll(baseSpec, effects);
  if (added.spec === null) return { base, ready: false, problems: added.problems };
  const problems = fitProblems(dataset, added.spec, settings);
  if (problems.length > 0) return { base, ready: false, problems };
  const fullSpec = added.spec;
  return { base, ready: true, dataset, fingerprint, baseSpec, fullSpec, effects, settings };
}

/**
 * Where the base Model's fit ended, from its Run. A Run whose estimates this
 * version cannot read (an older fitting Tool's) gives none, and the first
 * step's Models start at the base Model's initial values, as they did before
 * covariate-search 0.3.0; each Model's Specification as fitted, in the output,
 * shows what it started from.
 */
async function baseEstimates(project: ProjectReader, base: ModelInRun): Promise<ModelEstimates> {
  const record = await project.readRun(base.reference.run);
  return (
    estimatesOf(fittedModelOutput(record, base.reference)) ?? {
      parameters: [],
      covariateEffects: [],
      residualError: {},
    }
  );
}

/** What the procedure needs of a fitted Model. */
function searchFit(
  fitted: Pick<FitOutput, "specification" | "fittedModel">,
  estimates: ModelEstimates,
): SearchFit {
  return {
    specification: fitted.specification,
    estimates,
    estimatedParameters: fitted.fittedModel.estimatedParameters,
    objectiveFunction: fitted.fittedModel.objectiveFunction,
  };
}

/**
 * Fitting through R as the search's procedure asks: each step's Models in
 * one fit_models call, recording each as a Candidate Model with its files,
 * within what is left of the time limit.
 */
function fitEngine(
  dataset: Dataset,
  /** The records every fit reads, with every covariate column of the search. */
  data: unknown,
  settings: FittingSettings,
  context: FitContext,
  r: { call(method: string, params: unknown, options?: object): Promise<unknown> },
  callOptions: () => object,
) {
  const candidates: CovariateSearchOutput["candidates"] = [];
  const runFiles: RunFile[] = [];
  const fit = async (requests: readonly FitRequest[]): Promise<SearchModel[]> => {
    const modelRequests = requests.map((request) => modelRequest(dataset, request.specification));
    const outcomes = engineOutcomes.parse(
      await r.call(
        "fit_models",
        {
          data,
          units: context.units,
          blq: settings.blq ?? null,
          estimation: context.estimation,
          candidates: requests.map(({ name }, index) => ({ name, ...modelRequests[index] })),
        },
        callOptions(),
      ),
    );
    return requests.map((request, index) => {
      const outcome = outcomes[index];
      if (outcome?.name !== request.name) {
        throw new Error("R did not answer for the search's Models, in their order.");
      }
      if (outcome.status === "failed") {
        candidates.push({ ...outcome, basedOn: request.basedOn });
        return { name: request.name, effects: request.effects, fit: null, error: outcome.error };
      }
      const fitted = fitOutputOf(request.specification, outcome.result, {
        ...context,
        basedOn: request.basedOn,
      });
      candidates.push({ name: request.name, status: "succeeded", ...fitted });
      runFiles.push(...fitFiles(outcome.result, request.name));
      return {
        name: request.name,
        effects: request.effects,
        fit: searchFit(fitted, fitted),
        error: null,
      };
    });
  };
  const test = async (
    tests: readonly { reduced: number | null; full: number | null; degreesOfFreedom: number }[],
  ) => engineTests.parse(await r.call("likelihood_ratio_tests", { tests }, callOptions()));
  return { fit, test, candidates, runFiles };
}

export const covariateSearch = defineTool({
  name: "covariate-search",
  description:
    "Stepwise covariate search (D41) from a fitted base Model, of effects the user approved: the user is asked before every call and shown its preview (the base Model, each effect with its reason, the most Models it can fit), so give each effect its reason. Forward inclusion adds, one step at a time, the listed covariate effect with the lowest likelihood-ratio p-value while it is below `forward` (default 0.05); backward elimination then removes, one step at a time, the added effect whose removal has the highest p-value while it is at least `backward` (default 0.01); ties go to the effect listed first. Every Model is fitted as the base Model was (estimation method, seed, BLQ handling, infusion duration), each step's in parallel, starting from the estimates of the Model its step started from (an added effect at its own initial value); a Model fitted earlier is reused. Reports each step's tests (OFV, statistic, degrees of freedom, p-value), the selected Model and its effects. Models of the search are named alone in its output, such as f1-cl-wt: each is the Candidate Model <run>/<name> of the Run, in the Model History, for diagnose-model, compare-models and select-model. It does not change the Current Model.",
  version: "0.3.0",
  input,
  output,
  // The effects tested are the user's to approve (D41).
  confirmation: "approval",
  async execute(input, { project, r, signal }) {
    const deadline = Date.now() + input.timeLimitMinutes * 60_000;
    const plan = await planSearch(project, input);
    if (!plan.ready) {
      throw new Error(
        ["This covariate search cannot run:", ...plan.problems.map((p) => `- ${p}`)].join("\n"),
      );
    }
    const { dataset, fingerprint, base, baseSpec, fullSpec, effects, settings } = plan;

    const callOptions = () => {
      const timeoutMs = deadline - Date.now();
      if (timeoutMs <= 0) {
        throw new Error(
          `The covariate search reached its time limit of ${String(input.timeLimitMinutes)} minutes.`,
        );
      }
      return { timeoutMs, ...(signal === undefined ? {} : { signal }) };
    };
    const engine = fitEngine(
      dataset,
      fitRecords(dataset, [modelRequest(dataset, fullSpec)], settings.infusionDuration),
      settings,
      fitContextOf(dataset, fingerprint, settings),
      r,
      callOptions,
    );
    const result = await searchCovariates(
      {
        base: {
          name: input.basedOn,
          effects: [],
          fit: searchFit(
            { specification: baseSpec, fittedModel: base.fittedModel },
            await baseEstimates(project, base),
          ),
          error: null,
        },
        baseLabel: base.fittedModel.label ?? `Model ${formatModelReference(base.reference)}`,
        effects,
        forward: input.forward,
        backward: input.backward,
      },
      engine,
    );

    const { candidates, runFiles } = engine;
    if (!candidates.some((c) => c.status === "succeeded")) {
      throw new Error(
        [
          "No Model of the covariate search could be fitted:",
          ...candidates.map((c) => `- ${c.name}: ${c.status === "failed" ? c.error : ""}`),
        ].join("\n"),
      );
    }
    const name = (i: number) => {
      const effect = effects[i];
      return effect === undefined ? "?" : effectName(effect);
    };
    const selectedEffects = [...result.selected.effects]
      .sort((a, b) => a - b)
      .flatMap((i) => {
        const effect = effects[i];
        return effect === undefined
          ? []
          : [{ parameter: effect.parameter, column: effect.column, form: effect.form }];
      });
    const added = result.steps.flatMap((s) =>
      s.direction === "forward" && s.chosen !== null ? [name(s.chosen)] : [],
    );
    const removed = result.steps.flatMap((s) =>
      s.direction === "backward" && s.chosen !== null ? [name(s.chosen)] : [],
    );
    const fitted = candidates.filter((c) => c.status === "succeeded").length;
    return {
      output: {
        basedOn: input.basedOn,
        forward: input.forward,
        backward: input.backward,
        effects: input.effects,
        steps: result.steps.map((s) => ({
          ...s,
          tests: s.tests.map((t) => ({ ...t, name: name(t.effect) })),
        })),
        selected: result.selected.name,
        selectedEffects,
        candidates,
      },
      summary: `Covariate search from ${input.basedOn}: added ${added.length === 0 ? "none" : added.join(", ")}; removed ${removed.length === 0 ? "none" : removed.join(", ")}; selected ${result.selected.name} (${String(fitted)} of ${String(candidates.length)} Models fitted)`,
      datasetFingerprint: fingerprint,
      runFiles,
    };
  },
  preview: {
    output: preview,
    async build(input, { project }) {
      const plan = await planSearch(project, input);
      const { fittedModel, specification } = plan.base;
      return {
        basedOn: input.basedOn,
        base: {
          label: fittedModel.label,
          estimation: fittedModel.estimation.method,
          objectiveFunction: fittedModel.objectiveFunction,
          covariates: (specification?.covariates ?? []).map((effect) =>
            effectSummary.parse(effect),
          ),
        },
        effects: input.effects,
        forward: input.forward,
        backward: input.backward,
        timeLimitMinutes: input.timeLimitMinutes,
        maximumFits: maximumFits(input.effects.length),
        blockers: plan.ready ? [] : [...plan.problems],
      };
    },
    // What stops a search is the Agent's to fix (another base Model or
    // other effects), not the user's to approve away.
    blockers: (preview) => preview.blockers,
  },
  // The steps, and the selected Model's fit output in full; the other
  // Models' summaries are in the steps, and their outputs stay in the Run
  // (their references resolve for diagnose-model and compare-models).
  // Aggregates and per-subject parameters only (ADR-0002).
  agentView: ({ candidates, ...result }) => ({
    ...result,
    selectedModel: candidates.find((c) => c.name === result.selected) ?? null,
  }),
});
