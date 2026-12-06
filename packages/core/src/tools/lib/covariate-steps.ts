/**
 * The stepwise procedure of a covariate search (D41), apart from the Tool's
 * input and output: which Models each step fits, how a step's tests choose
 * the effect to add or remove, and the Models fitted so far. A Model of the
 * search is the base Model's Specification as fitted plus a set of the
 * listed effects, so it depends only on that set: a set fitted earlier is
 * reused. Fitting and testing are passed in, so that the procedure only
 * orchestrates: R fits and computes every statistic and p-value.
 */
import {
  covariateNesting,
  withCovariateEffects,
  type CovariateEffect,
  type ModelSpecification,
} from "../../model/index.ts";

/** Forward inclusion adds effects; backward elimination removes them. */
export type Direction = "forward" | "backward";

/** A fitted Model of the search as the procedure needs it. */
export interface SearchFit {
  /** The Specification as fitted, which nesting compares. */
  readonly specification: ModelSpecification;
  readonly estimatedParameters: number;
  readonly objectiveFunction: number | null;
}

/** A Model the search fitted or tried to: the base Model, or one of its Candidate Models. */
export interface SearchModel {
  /** The base Model's reference, or a Candidate Model's name (of the search's own Run). */
  readonly name: string;
  /** The listed effects it adds to the base Model, by their position in the list, in order. */
  readonly effects: readonly number[];
  /** Null when its fit failed. */
  readonly fit: SearchFit | null;
  readonly error: string | null;
}

/** One Model a step asks to fit. */
export interface FitRequest {
  readonly name: string;
  readonly effects: readonly number[];
  readonly specification: ModelSpecification;
  /** The Model the step started from. */
  readonly basedOn: string;
}

/** A likelihood-ratio test R computed. */
export interface LikelihoodRatio {
  readonly statistic: number;
  readonly degreesOfFreedom: number;
  readonly pValue: number;
}

/** One effect a step tested: the Model with it added (forward) or removed (backward). */
export interface StepTest {
  /** The effect's position in the list. */
  readonly effect: number;
  /** The Model that adds or removes it. */
  readonly model: string;
  /** True when that Model was fitted by an earlier step and not again. */
  readonly reused: boolean;
  readonly objectiveFunction: number | null;
  /** Null when the Model failed, gave no objective function, or could not be compared. */
  readonly likelihoodRatio: LikelihoodRatio | null;
  /** Why there is no test; null when there is one. */
  readonly error: string | null;
}

export interface Step {
  readonly direction: Direction;
  /** 1, 2, ... within its direction. */
  readonly number: number;
  /** The Model the step started from. */
  readonly from: string;
  readonly tests: readonly StepTest[];
  /** The effect added or removed; null when none met the level, which ends the direction. */
  readonly chosen: number | null;
  /** The Model the step ended with: the chosen test's Model, or `from`. */
  readonly result: string;
}

export interface SearchSettings {
  readonly base: SearchModel & { readonly fit: SearchFit; readonly effects: readonly [] };
  /** The base Model's Specification as fitted, which every Model of the search extends. */
  readonly baseSpecification: ModelSpecification;
  readonly baseLabel: string;
  readonly effects: readonly CovariateEffect[];
  /** Include an effect when its p-value is below this. */
  readonly forward: number;
  /** Keep an effect while its removal's p-value is below this. */
  readonly backward: number;
}

/** What the procedure asks of the engine. */
export interface SearchEngine {
  /** Fit these Models, in parallel; one outcome per request, in order. */
  fit(requests: readonly FitRequest[]): Promise<SearchModel[]>;
  /** Likelihood-ratio tests of reduced against full Models; null where an OFV is missing. */
  test(
    tests: readonly { reduced: number | null; full: number | null; degreesOfFreedom: number }[],
  ): Promise<(LikelihoodRatio | null)[]>;
}

export interface SearchResult {
  readonly steps: readonly Step[];
  /** Every Model fitted or tried, in the order fitted, the base Model first. */
  readonly models: readonly SearchModel[];
  /** The Model the search ends with. */
  readonly selected: SearchModel;
}

/** "CL~WT", as an effect is named for people. */
export function effectName(effect: Pick<CovariateEffect, "parameter" | "column">): string {
  return `${effect.parameter}~${effect.column}`;
}

/** The part of a Candidate Model's name that names an effect: "cl-wt". */
function effectSlug(effect: CovariateEffect): string {
  const slug = `${effect.parameter}-${effect.column}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "effect" : slug;
}

/** Each effect's part of a name, made unique when two columns read alike ("cl-wt", "cl-wt-2"). */
export function effectSlugs(effects: readonly CovariateEffect[]): string[] {
  const seen = new Map<string, number>();
  return effects.map((effect) => {
    const slug = effectSlug(effect);
    const count = (seen.get(slug) ?? 0) + 1;
    seen.set(slug, count);
    return count === 1 ? slug : `${slug}-${String(count)}`;
  });
}

const LABEL_LENGTH = 200;

/** The base Model's label plus the effects in words, within a Specification's label length. */
function labelOf(base: string, effects: readonly CovariateEffect[]): string {
  const label = `${base} + ${effects.map(effectName).join(", ")}`;
  return label.length <= LABEL_LENGTH ? label : `${label.slice(0, LABEL_LENGTH - 1)}…`;
}

const keyOf = (effects: readonly number[]) => [...effects].sort((a, b) => a - b).join(",");

/** The lowest p-value, then the largest statistic, then the first listed; or highest p-value, smallest statistic. */
function choose(tests: readonly StepTest[], direction: Direction, level: number): number | null {
  const candidates = tests.filter((t) => {
    const p = t.likelihoodRatio?.pValue;
    if (p === undefined || Number.isNaN(p)) return false;
    return direction === "forward" ? p < level : p >= level;
  });
  const sign = direction === "forward" ? 1 : -1;
  const [best] = [...candidates].sort((a, b) => {
    const pa = a.likelihoodRatio?.pValue ?? 0;
    const pb = b.likelihoodRatio?.pValue ?? 0;
    const sa = a.likelihoodRatio?.statistic ?? 0;
    const sb = b.likelihoodRatio?.statistic ?? 0;
    return sign * (pa - pb) || sign * (sb - sa) || a.effect - b.effect;
  });
  return best?.effect ?? null;
}

/**
 * Run the search: forward inclusion from the base Model, then backward
 * elimination of the effects it added. Each step fits the Models it has not
 * fitted yet in one engine call and tests them in another.
 */
export async function searchCovariates(
  settings: SearchSettings,
  engine: SearchEngine,
): Promise<SearchResult> {
  const { base, effects } = settings;
  const slugs = effectSlugs(effects);
  const models = new Map<string, SearchModel>([[keyOf([]), base]]);
  const steps: Step[] = [];

  const specificationOf = (set: readonly number[]) => {
    const added = [...set].sort((a, b) => a - b).map((i) => effects[i] as CovariateEffect);
    return {
      ...withCovariateEffects(settings.baseSpecification, added),
      label: labelOf(settings.baseLabel, added),
    };
  };

  const runStep = async (direction: Direction, number: number, current: SearchModel) => {
    const testing =
      direction === "forward"
        ? effects.map((_, i) => i).filter((i) => !current.effects.includes(i))
        : current.effects;
    if (testing.length === 0) return null;
    const setFor = (effect: number) =>
      direction === "forward"
        ? [...current.effects, effect]
        : current.effects.filter((e) => e !== effect);
    const prefix = direction === "forward" ? "f" : "b";
    const requests = testing.flatMap((effect): FitRequest[] => {
      const set = setFor(effect);
      if (models.has(keyOf(set))) return [];
      return [
        {
          name: `${prefix}${String(number)}-${slugs[effect] ?? "effect"}`,
          effects: set,
          specification: specificationOf(set),
          basedOn: current.name,
        },
      ];
    });
    const fitted = requests.length === 0 ? [] : await engine.fit(requests);
    for (const model of fitted) models.set(keyOf(model.effects), model);

    const pairs = testing.map((effect) => {
      const model = models.get(keyOf(setFor(effect)));
      if (model === undefined) throw new Error("A Model of the search was not fitted.");
      const [reduced, full] = direction === "forward" ? [current, model] : [model, current];
      const nesting =
        reduced.fit === null || full.fit === null ? null : covariateNesting(reduced.fit, full.fit);
      return { effect, model, reduced, full, nesting };
    });
    const comparable = pairs.filter((pair) => pair.nesting !== null);
    const results =
      comparable.length === 0
        ? []
        : await engine.test(
            comparable.map(({ reduced, full, nesting }) => ({
              reduced: reduced.fit?.objectiveFunction ?? null,
              full: full.fit?.objectiveFunction ?? null,
              degreesOfFreedom: nesting?.degreesOfFreedom ?? 0,
            })),
          );
    const tests = pairs.map((pair): StepTest => {
      const { effect, model, nesting } = pair;
      const result = results[comparable.indexOf(pair)] ?? null;
      const error =
        model.fit === null
          ? (model.error ?? "The fit failed.")
          : nesting === null
            ? "It is not the Model the step started from plus or minus covariate effects, so it could not be tested."
            : result === null
              ? "A fit gave no objective function to test."
              : null;
      return {
        effect,
        model: model.name,
        reused: !fitted.includes(model),
        objectiveFunction: model.fit?.objectiveFunction ?? null,
        likelihoodRatio: result,
        error,
      };
    });
    const level = direction === "forward" ? settings.forward : settings.backward;
    const chosen = choose(tests, direction, level);
    const next = pairs.find((pair) => pair.effect === chosen)?.model ?? current;
    steps.push({ direction, number, from: current.name, tests, chosen, result: next.name });
    return chosen === null ? null : next;
  };

  let current: SearchModel = base;
  for (const direction of ["forward", "backward"] as const) {
    for (let number = 1; ; number++) {
      const next = await runStep(direction, number, current);
      if (next === null) break;
      current = next;
    }
  }
  return { steps, models: [...models.values()], selected: current };
}
