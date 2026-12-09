/**
 * The individualize-dose Tool (M5-2, M5-4, D39, D40, D43): one patient's
 * Dosing Range from each of one or more Published Models in the library. The
 * patient is checked against each Model here before R runs: a missing input
 * is named, never guessed, and a documented default is used and reported
 * with the paper's words. Without `models`, the Models used are those whose
 * population takes the patient (R checks the ranges). R (r/R/individualize.R)
 * computes the Derived Covariates, warns of extrapolation, estimates the
 * patient's parameters a priori or, with levels, by maximum a posteriori, and
 * judges every dose on the drug's grid at steady state against every target.
 * With several Models, `agreement` compares their ranges (dose-agreement.ts).
 * Reads no Dataset; labelled not for clinical use (D2).
 */
import { z } from "zod";
import {
  checkPatient,
  describeDerivation,
  INPUTS,
  isInputName,
  loadLibrary,
  parameterUnit,
  patient,
  source,
  type LibraryDrug,
  type DefaultUsed,
  type InputName,
  type PublishedModel,
} from "../../published/index.ts";
import {
  describeQuantity,
  describeTarget,
  duration,
  exposureTarget,
  targetExposure,
  type ExposureTarget,
  type Quantity,
} from "../../regimen/index.ts";
import { defineTool } from "../../tool/index.ts";
import { parseUnit } from "../../units/index.ts";
import { agreementOf, agreementStatus, dosesText } from "./dose-agreement.ts";
import { DEFAULT_SEED, fitCallOptions, randomSeed } from "./fit-request.ts";
import { engineInputs, engineModel } from "./published-request.ts";
import { engineTarget, inCanonical } from "./regimen-request.ts";

/** Every output of the Tool starts with this (D2). */
export const NOT_FOR_CLINICAL_USE = "Not for clinical use";

const sourcedTarget = z
  .object({
    target: exposureTarget,
    source: source.describe("Where the target comes from: the protocol or guideline."),
  })
  .strict();

const input = z
  .object({
    drug: z.string().min(1).describe("A drug in the library, such as vancomycin."),
    models: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        'The Published Models to use, by id, such as ["buelga-2005"]. Default: every Model of the drug whose population takes the patient without extrapolation, or all of them with a warning when none does; the patient needs every Model\'s inputs.',
      ),
    patient: patient.describe(
      "The patient: inputs with units, doses given and levels measured, at a day of treatment and a clock time.",
    ),
    targets: z
      .array(sourcedTarget)
      .min(1)
      .optional()
      .describe("Exposure Targets, each with its source, in place of the drug's own."),
    intervals: z
      .array(duration)
      .min(1)
      .optional()
      .describe("Some of the drug's practical dosing intervals. Default: all of them."),
    uncertainty: z
      .object({ samples: z.number().int().min(100).max(10_000).default(1000) })
      .strict()
      .optional()
      .describe(
        "Give each dose in a Dosing Range the probability of meeting every target, from this many samples of the patient's remaining uncertainty.",
      ),
    seed: randomSeed
      .default(DEFAULT_SEED)
      .describe(`The random seed for the samples. Default: ${String(DEFAULT_SEED)}.`),
    timeLimitMinutes: z
      .number()
      .positive()
      .max(60)
      .default(10)
      .describe("Stop if one Model runs longer than this. Default: 10 minutes."),
  })
  .strict();

type Input = z.output<typeof input>;

const quantity = z.object({ value: z.number(), unit: z.string() });

const status = z.enum(["met", "below", "above"]);

const engineDose = z.object({
  dose: quantity,
  infusionDuration: quantity,
  targets: z.array(z.object({ name: z.string(), status, exposure: z.number().nullish() })),
  probability: z.number().nullish(),
});

const engineResult = z.object({
  approach: z.enum(["a-priori", "bayesian"]),
  covariates: z.record(z.string(), z.number()),
  extrapolation: z.array(z.string()),
  parameters: z.array(z.object({ name: z.string(), typical: z.number(), individual: z.number() })),
  eta: z.record(z.string(), z.number()).nullish(),
  levels: z.array(
    z.object({
      observed: z.number().nullish(),
      belowLimit: z.number().nullish(),
      typical: z.number(),
      individual: z.number(),
    }),
  ),
  intervals: z.array(z.object({ doses: z.array(engineDose) })),
  warnings: z.array(z.string()),
});

const doseOutput = z.object({
  dose: quantity,
  infusionDuration: quantity,
  /** At steady state, over the last interval or the last 24 hours. */
  exposure: z.array(
    z.object({
      target: z.string(),
      value: z.number().nullable(),
      unit: z.string().nullable(),
      status,
    }),
  ),
  /** The probability of meeting every target, with `uncertainty`. */
  probability: z.number().nullable(),
});

const output = z.object({
  label: z.literal(NOT_FOR_CLINICAL_USE),
  drug: z.object({ drug: z.string(), name: z.string() }),
  targets: z.array(
    z.object({ name: z.string(), description: z.string(), source, note: z.string().optional() }),
  ),
  settings: z.object({ samples: z.number().int().nullable(), seed: z.number().int() }),
  /** How the Models were chosen: named in `models`, or by population, with those left out and their ranges the patient lies outside. */
  selection: z.object({
    requested: z.boolean(),
    leftOut: z.array(z.object({ id: z.string(), reason: z.string() })),
  }),
  models: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      source: z.string(),
      approach: z.enum(["a-priori", "bayesian"]),
      /** Levels the estimate used. */
      levels: z.number().int(),
      covariates: z.array(
        z.object({
          name: z.string(),
          value: z.number(),
          unit: z.string().nullable(),
          from: z.string(),
        }),
      ),
      defaults: z.array(
        z.object({
          input: z.string(),
          value: z.unknown(),
          words: z.string(),
          location: z.string(),
        }),
      ),
      extrapolation: z.array(z.string()),
      parameters: z.array(
        z.object({
          name: z.string(),
          description: z.string(),
          unit: z.string(),
          typical: z.number(),
          individual: z.number(),
        }),
      ),
      eta: z.record(z.string(), z.number()).nullable(),
      fit: z.array(
        z.object({
          time: z.object({ day: z.number(), clock: z.string() }),
          unit: z.string(),
          observed: z.number().nullable(),
          belowLimit: z.number().nullable(),
          typical: z.number(),
          individual: z.number(),
        }),
      ),
      intervals: z.array(
        z.object({
          interval: quantity,
          /** The doses meeting every target, lowest first; empty when none does. */
          range: z.array(doseOutput),
          /**
           * When no dose meets every target: the highest dose below every
           * target's maximum, and the lowest above a target's maximum.
           */
          nearest: z
            .object({ below: doseOutput.nullable(), above: doseOutput.nullable() })
            .nullable(),
        }),
      ),
      warnings: z.array(z.string()),
    }),
  ),
  /** With several Models: per interval, whether their Dosing Ranges agree (D40). */
  agreement: z
    .array(
      z.object({
        interval: quantity,
        status: agreementStatus,
        /** The doses in every Model's range. */
        shared: z.array(quantity),
        description: z.string(),
      }),
    )
    .nullable(),
  warnings: z.array(z.string()),
});

/** The output of the individualize-dose Tool. */
export type IndividualizeDoseOutput = z.output<typeof output>;

type DoseOutput = z.output<typeof doseOutput>;

/** A value R must have returned for `what`. */
function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`R returned no result for ${what}.`);
  return value;
}

/** The drug's Exposure Targets, or the user's in their place, each with its source. */
function targetsFor(input: Input, drug: LibraryDrug): readonly LibraryDrug["targets"][number][] {
  return input.targets ?? drug.targets;
}

/** The drug's practical intervals, or those of them the user names. */
function intervalsFor(input: Input, drug: LibraryDrug): readonly Quantity[] {
  if (input.intervals === undefined) return drug.regimens.intervals;
  const same = (a: Quantity, b: Quantity) =>
    a.value === b.value && parseUnit(a.unit).symbol === parseUnit(b.unit).symbol;
  const unknown = input.intervals.filter((i) => !drug.regimens.intervals.some((d) => same(i, d)));
  if (unknown.length > 0) {
    throw new Error(
      `${drug.name}'s practical intervals are ${drug.regimens.intervals.map(describeQuantity).join(", ")}; ${unknown.map(describeQuantity).join(", ")} is not one of them.`,
    );
  }
  return input.intervals;
}

/** Each input a Model needs that the patient lacks and the paper gives no default for. */
function missingProblems(model: PublishedModel, missing: readonly InputName[]): string[] {
  return missing.map(
    (name) =>
      `${model.id} needs the patient's ${name}, which the paper gives no default for: ${INPUTS[name].description} Ask for it; never guess it (D39).`,
  );
}

/** What keeps the request from running whatever the Model, before R runs. */
function requestProblems(input: Input, targets: readonly ExposureTarget[]): string[] {
  const problems: string[] = [];
  for (const target of targets) {
    if (typeof target.window === "object") {
      problems.push(
        `Target ${target.name}: a Dosing Range is judged at steady state, so give its window as last-interval or last-24h.`,
      );
    }
  }
  if (input.patient.levels.length > 0 && input.patient.doses.length === 0) {
    problems.push("Levels need the doses given before them: give the patient's doses.");
  }
  return problems;
}

function rangesFor(model: PublishedModel) {
  return model.population.ranges.map((range) => ({
    of: range.of,
    kind: isInputName(range.of) && !(range.of in model.covariates) ? "input" : "covariate",
    minimum: range.minimum ?? null,
    maximum: range.maximum ?? null,
    unit: range.unit === undefined ? null : parseUnit(range.unit).symbol,
    basis: range.basis,
    reported: range.reported,
  }));
}

function patientFor(model: PublishedModel, input: Input) {
  const { doses, levels } = input.patient;
  return {
    inputs: engineInputs(model, input.patient.inputs),
    doses: doses.map((d) => ({
      amount: inCanonical(d.amount),
      start: d.start,
      infusionDuration: d.infusionDuration === undefined ? null : inCanonical(d.infusionDuration),
    })),
    levels: levels.map((l) => ({
      ...(l.concentration === undefined ? {} : { concentration: inCanonical(l.concentration) }),
      ...(l.belowLimit === undefined ? {} : { belowLimit: inCanonical(l.belowLimit) }),
      time: l.time,
    })),
  };
}

/** A Dosing Range per interval from every dose R judged: the span meeting every target, or the nearest doses. */
function intervalOutput(
  interval: Quantity,
  engine: z.output<typeof engineResult>["intervals"][number],
  targets: readonly ExposureTarget[],
) {
  const doses: DoseOutput[] = engine.doses.map((d) => ({
    dose: d.dose,
    infusionDuration: d.infusionDuration,
    exposure: d.targets.map((t, k) => ({
      target: t.name,
      value: t.exposure ?? null,
      unit: targetExposure(required(targets[k], `target ${t.name}`))?.unit ?? null,
      status: t.status,
    })),
    probability: d.probability ?? null,
  }));
  const range = doses.filter((d) => d.exposure.every((e) => e.status === "met"));
  if (range.length > 0) return { interval, range, nearest: null };
  const isAbove = (d: DoseOutput) => d.exposure.some((e) => e.status === "above");
  const below = doses.filter((d) => !isAbove(d)).at(-1) ?? null;
  const above = doses.find(isAbove) ?? null;
  return { interval, range: [], nearest: { below, above } };
}

function summaryOf(out: IndividualizeDoseOutput): string {
  const approach = out.models[0]?.approach === "bayesian" ? "Bayesian" : "a priori";
  const ids = out.models.map((m) => m.id);
  const models =
    ids.length > 1 ? `${ids.slice(0, -1).join(", ")} and ${String(ids.at(-1))}` : String(ids[0]);
  const per =
    out.agreement === null
      ? (out.models[0]?.intervals ?? []).map(
          (i) => `every ${describeQuantity(i.interval)} ${dosesText(i.range.map((d) => d.dose))}`,
        )
      : out.agreement.map((a) => {
          const every = `every ${describeQuantity(a.interval)}`;
          if (a.status === "agree") {
            return `${every} agree on ${a.shared.map(describeQuantity).join(", ")}`;
          }
          return a.status === "disagree" ? `${every} disagree` : `${every} none`;
        });
  return `${NOT_FOR_CLINICAL_USE}. ${out.drug.name}, ${models}, ${approach}: ${per.join("; ")}`;
}

/** One call of an R method, with the Tool's time limit and cancellation. */
type EngineCall = (method: string, params: unknown) => Promise<unknown>;

/** A Model chosen to dose from, with the defaults it fills in. */
interface Chosen {
  readonly model: PublishedModel;
  readonly defaults: readonly DefaultUsed[];
}

/** The engine's request for each Model's extrapolation warnings. */
const extrapolationResult = z.array(z.array(z.string()));

/**
 * The Models to dose from: those named; or, by default, those of the drug
 * whose population takes the patient (R's extrapolation warnings), all of
 * them with a warning when none does. Every Model used needs the patient's
 * inputs.
 */
async function chooseModels(
  input: Input,
  drug: LibraryDrug,
  call: EngineCall,
): Promise<{
  chosen: Chosen[];
  selection: IndividualizeDoseOutput["selection"];
  warnings: string[];
}> {
  const checked = (model: PublishedModel) => ({
    model,
    ...checkPatient(model, input.patient.inputs),
  });
  if (input.models !== undefined) {
    const unknown = input.models.filter((id) => !drug.models.some((m) => m.id === id));
    if (unknown.length > 0) {
      throw new Error(
        `${drug.name} has no Published Model ${unknown.map((id) => `"${id}"`).join(", ")}; it has ${drug.models.map((m) => m.id).join(", ")}.`,
      );
    }
    if (new Set(input.models).size < input.models.length) {
      throw new Error("Name each Published Model in models once.");
    }
    const named = input.models.map((id) =>
      checked(
        required(
          drug.models.find((m) => m.id === id),
          id,
        ),
      ),
    );
    refuse(named.flatMap((c) => missingProblems(c.model, c.missing)));
    return { chosen: named, selection: { requested: true, leftOut: [] }, warnings: [] };
  }

  // Every Model of the drug, so a missing input is asked for, never a Model quietly dropped (D39).
  const all = drug.models.map(checked);
  refuse(
    all.flatMap((c) => missingProblems(c.model, c.missing)),
    "Or name in models the Published Models to use.",
  );
  const extrapolation = extrapolationResult.parse(
    await call("patient_extrapolation", {
      models: all.map((c) => ({
        covariates: engineModel(c.model).covariates,
        ranges: rangesFor(c.model),
        inputs: engineInputs(c.model, input.patient.inputs),
      })),
    }),
  );
  const judged = all.map((c, k) => ({ ...c, warnings: required(extrapolation[k], c.model.id) }));
  const within = judged.filter((c) => c.warnings.length === 0);
  if (within.length === 0) {
    return {
      chosen: all,
      selection: { requested: false, leftOut: [] },
      warnings: [
        `No Published Model's population takes this patient without extrapolation, so every Model is used: ${all.map((c) => c.model.id).join(", ")}.`,
      ],
    };
  }
  const leftOut = judged
    .filter((c) => c.warnings.length > 0)
    .map((c) => ({ id: c.model.id, reason: c.warnings.join(" ") }));
  return { chosen: within, selection: { requested: false, leftOut }, warnings: [] };
}

/** Throws the request's problems, when there are any, with `hint` after them. */
function refuse(problems: readonly string[], hint?: string): void {
  if (problems.length > 0) {
    throw new Error(
      [
        "This patient cannot be dosed yet:",
        ...problems.map((p) => `- ${p}`),
        ...(hint === undefined ? [] : [hint]),
      ].join("\n"),
    );
  }
}

/** What every Model's dosing shares. */
interface DoseRequest {
  readonly input: Input;
  readonly drug: LibraryDrug;
  readonly targets: readonly ExposureTarget[];
  readonly intervals: readonly Quantity[];
  readonly call: EngineCall;
}

/** One Model's result for the patient: R's estimate and judgements, shaped. */
async function doseFrom(
  { model, defaults }: Chosen,
  { input, drug, targets, intervals, call }: DoseRequest,
): Promise<IndividualizeDoseOutput["models"][number]> {
  const { regimens } = drug;
  const result = engineResult.parse(
    await call("individualize_dose", {
      ...engineModel(model),
      parameters: Object.fromEntries(
        Object.entries(model.parameters).map(([name, p]) => [
          name,
          { unit: parseUnit(p.unit).symbol, modelUnit: parameterUnit(model.units, p.unit) },
        ]),
      ),
      ranges: rangesFor(model),
      patient: patientFor(model, input),
      targets: targets.map(engineTarget),
      intervals: intervals.map(inCanonical),
      grid: {
        minimum: inCanonical(regimens.minimumDose),
        maximum: inCanonical(regimens.maximumDose),
        step: inCanonical(regimens.doseStep),
      },
      infusion: {
        minimumDuration: inCanonical(regimens.infusion.minimumDuration),
        maximumRate:
          regimens.infusion.maximumRate === undefined
            ? null
            : {
                value: regimens.infusion.maximumRate.value,
                unit: parseUnit(regimens.infusion.maximumRate.unit, { expect: ["mass/time"] })
                  .symbol,
              },
      },
      uncertainty: input.uncertainty ?? null,
      seed: input.seed,
    }),
  );
  return {
    id: model.id,
    title: model.title,
    source: model.source.citation,
    approach: result.approach,
    levels: input.patient.levels.length,
    covariates: Object.entries(model.covariates).map(([name, definition]) => ({
      name,
      value: required(result.covariates[name], `covariate ${name}`),
      unit: definition.unit ?? null,
      from:
        "derived" in definition
          ? describeDerivation(definition.derived)
          : defaults.some((d) => d.input === definition.input)
            ? `the paper's default for ${definition.input}`
            : `the patient's ${definition.input}`,
    })),
    defaults: defaults.map((d) => ({ ...d })),
    extrapolation: result.extrapolation,
    parameters: result.parameters.map((p) => {
      const declared = required(model.parameters[p.name], `parameter ${p.name}`);
      return {
        name: p.name,
        description: declared.description,
        unit: declared.unit,
        typical: p.typical,
        individual: p.individual,
      };
    }),
    eta: result.eta ?? null,
    fit: result.levels.map((l, k) => {
      const level = required(input.patient.levels[k], `level ${String(k + 1)}`);
      return {
        time: level.time,
        unit: required(level.concentration ?? level.belowLimit, "a level's value").unit,
        observed: l.observed ?? null,
        belowLimit: l.belowLimit ?? null,
        typical: l.typical,
        individual: l.individual,
      };
    }),
    intervals: intervals.map((interval, k) => {
      const engine = required(result.intervals[k], `interval ${describeQuantity(interval)}`);
      return intervalOutput(interval, engine, targets);
    }),
    warnings: result.warnings,
  };
}

export const individualizeDose = defineTool({
  name: "individualize-dose",
  description:
    "Not for clinical use. One patient's Dosing Range from each of the drug's Published Models in the library (see published-models), by default those whose population takes the patient: from the patient's inputs with units (missing inputs are refused, never guessed; the paper's documented defaults are used and reported), doses given and levels measured at a day of treatment and clock time, estimate the patient's parameters a priori or, with levels, by maximum a posteriori (Bayesian), and for each of the drug's practical intervals give the doses on its dose step, at steady state, whose exposure meets every target (the drug's, with sources, or the user's with theirs), or the nearest doses when none does; optionally each dose's probability of meeting every target. Warns when the patient lies outside a source population. With several Models, `agreement` says per interval whether their Dosing Ranges share doses or disagree: lay a disagreement out for the user, never average or pick (D40). Reads no Dataset.",
  version: "0.2.0",
  input,
  output,
  async execute(input, { r, signal, library: folder }) {
    const library = await loadLibrary(folder);
    const drug = library.drug(input.drug);
    if (drug === undefined) {
      throw new Error(
        `The library has no drug "${input.drug}"; it holds ${library.drugs.map((d) => d.drug).join(", ")}.`,
      );
    }
    const sourced = targetsFor(input, drug);
    const targets = sourced.map((t) => t.target);
    const intervals = intervalsFor(input, drug);
    refuse(requestProblems(input, targets));
    const call = (method: string, params: unknown) =>
      r.call(method, params, fitCallOptions(input, signal));
    const { chosen, selection, warnings } = await chooseModels(input, drug, call);

    const models: IndividualizeDoseOutput["models"] = [];
    for (const c of chosen) {
      models.push(await doseFrom(c, { input, drug, targets, intervals, call }));
    }
    const out: IndividualizeDoseOutput = {
      label: NOT_FOR_CLINICAL_USE,
      drug: { drug: drug.drug, name: drug.name },
      targets: sourced.map((t) => ({
        name: t.target.name,
        description: describeTarget(t.target),
        source: t.source,
        ...(t.note === undefined ? {} : { note: t.note }),
      })),
      settings: { samples: input.uncertainty?.samples ?? null, seed: input.seed },
      selection,
      models,
      agreement:
        models.length < 2
          ? null
          : intervals.map((interval, k) => ({
              interval,
              ...agreementOf(
                models.map((m) => ({
                  model: m.id,
                  doses: required(
                    m.intervals[k],
                    `interval ${describeQuantity(interval)}`,
                  ).range.map((d) => d.dose),
                })),
              ),
            })),
      warnings,
    };
    return { output: out, summary: summaryOf(out) };
  },
  // One patient's de-identified values, which the Agent may see (D5, ADR-0002); no Dataset is read.
  agentView: (result) => result,
});
