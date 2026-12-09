/**
 * The individualize-dose Tool (M5-2, D39, D43): one patient's Dosing Range
 * from a Published Model in the library. The patient is checked against the
 * Model here before R runs: a missing input is named, never guessed, and a
 * documented default is used and reported with the paper's words. R
 * (r/R/individualize.R) computes the Derived Covariates, warns of
 * extrapolation, estimates the patient's parameters a priori or, with levels,
 * by maximum a posteriori, and judges every dose on the drug's grid at steady
 * state against every target. Reads no Dataset; labelled not for clinical use (D2).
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
  type PublishedModel,
  type TreatmentTime,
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
import { DEFAULT_SEED, fitCallOptions, randomSeed } from "./fit-request.ts";
import { canonical, engineInputs, engineModel } from "./published-request.ts";
import { engineTarget } from "./regimen-request.ts";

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
      .length(1)
      .describe('The Published Model to use, by id, such as ["buelga-2005"]: one in this version.'),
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
      .describe("Stop if it runs longer than this. Default: 10 minutes."),
  })
  .strict();

type Input = z.output<typeof input>;

const quantity = z.object({ value: z.number(), unit: z.string() });

const status = z.enum(["met", "below", "above"]);

const engineDose = z.object({
  dose: quantity,
  infusionDuration: quantity,
  steadyStateDoses: z.number().int(),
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
  intervals: z.array(
    z.object({ steadyStateDoses: z.number().int().nullish(), doses: z.array(engineDose) }),
  ),
  warnings: z.array(z.string()),
});

const doseOutput = z.object({
  dose: quantity,
  infusionDuration: quantity,
  /** Doses given before the steady-state interval it is judged over. */
  steadyStateAfter: z.number().int(),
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
          /** The doses from the lowest to the highest meeting every target; empty when none does. */
          range: z.array(doseOutput),
          /** When no dose meets every target: the nearest doses on either side. */
          nearest: z
            .object({ below: doseOutput.nullable(), above: doseOutput.nullable() })
            .nullable(),
        }),
      ),
      warnings: z.array(z.string()),
    }),
  ),
});

/** The output of the individualize-dose Tool. */
export type IndividualizeDoseOutput = z.output<typeof output>;

type DoseOutput = z.output<typeof doseOutput>;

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

/** Everything that keeps the patient's request from running, before R runs. */
function requestProblems(model: PublishedModel, input: Input, targets: readonly ExposureTarget[]) {
  const problems: string[] = [];
  const { missing } = checkPatient(model, input.patient.inputs);
  for (const name of missing) {
    problems.push(
      `${model.id} needs the patient's ${name}, which the paper gives no default for: ${INPUTS[name].description} Ask for it; never guess it (D39).`,
    );
  }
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
      amount: canonical(d.amount),
      start: d.start,
      infusionDuration: d.infusionDuration === undefined ? null : canonical(d.infusionDuration),
    })),
    levels: levels.map((l) => ({
      ...(l.concentration === undefined ? {} : { concentration: canonical(l.concentration) }),
      ...(l.belowLimit === undefined ? {} : { belowLimit: canonical(l.belowLimit) }),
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
    steadyStateAfter: d.steadyStateDoses,
    exposure: d.targets.map((t, k) => ({
      target: t.name,
      value: t.exposure ?? null,
      unit: targets[k] === undefined ? null : (targetExposure(targets[k])?.unit ?? null),
      status: t.status,
    })),
    probability: d.probability ?? null,
  }));
  const meets = doses.map((d) => d.exposure.every((e) => e.status === "met"));
  const lowest = meets.indexOf(true);
  if (lowest >= 0) {
    const highest = meets.lastIndexOf(true);
    return { interval, range: doses.slice(lowest, highest + 1), nearest: null };
  }
  const below = doses.filter((d) => d.exposure.some((e) => e.status === "below")).at(-1);
  const above = doses.find((d) => d.exposure.some((e) => e.status === "above"));
  return { interval, range: [], nearest: { below: below ?? null, above: above ?? null } };
}

function summaryOf(out: IndividualizeDoseOutput): string {
  const model = out.models[0];
  if (model === undefined) return `${NOT_FOR_CLINICAL_USE}: ${out.drug.name}`;
  const ranges = model.intervals
    .map((i) => {
      const every = `every ${describeQuantity(i.interval)}`;
      const first = i.range[0];
      const last = i.range.at(-1);
      if (first === undefined || last === undefined) return `${every} none`;
      return first === last
        ? `${every} ${describeQuantity(first.dose)}`
        : `${every} ${String(first.dose.value)}–${describeQuantity(last.dose)}`;
    })
    .join("; ");
  const approach = model.approach === "bayesian" ? "Bayesian" : "a priori";
  return `${NOT_FOR_CLINICAL_USE}. ${out.drug.name}, ${model.id}, ${approach}: ${ranges}`;
}

export const individualizeDose = defineTool({
  name: "individualize-dose",
  description:
    "Not for clinical use. One patient's Dosing Range from a Published Model in the library (see published-models): from the patient's inputs with units (missing inputs are refused, never guessed; the paper's documented defaults are used and reported), doses given and levels measured at a day of treatment and clock time, estimate the patient's parameters a priori or, with levels, by maximum a posteriori (Bayesian), and for each of the drug's practical intervals give the doses on its dose step, at steady state, whose exposure meets every target (the drug's, with sources, or the user's with theirs), or the nearest doses when none does; optionally each dose's probability of meeting every target. Warns when the patient lies outside the source population. Reads no Dataset.",
  version: "0.1.0",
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
    const [id] = input.models;
    const model = drug.models.find((m) => m.id === id);
    if (model === undefined) {
      throw new Error(
        `${drug.name} has no Published Model "${String(id)}"; it has ${drug.models.map((m) => m.id).join(", ")}.`,
      );
    }
    const sourced = targetsFor(input, drug);
    const targets = sourced.map((t) => t.target);
    const intervals = intervalsFor(input, drug);
    const problems = requestProblems(model, input, targets);
    if (problems.length > 0) {
      throw new Error(
        ["This patient cannot be dosed yet:", ...problems.map((p) => `- ${p}`)].join("\n"),
      );
    }

    const { regimens } = drug;
    const raw = await r.call(
      "individualize_dose",
      {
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
        intervals: intervals.map(canonical),
        grid: {
          minimum: canonical(regimens.minimumDose),
          maximum: canonical(regimens.maximumDose),
          step: canonical(regimens.doseStep),
        },
        infusion: {
          minimumDuration: canonical(regimens.infusion.minimumDuration),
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
      },
      fitCallOptions(input, signal),
    );
    const result = engineResult.parse(raw);
    const defaults = checkPatient(model, input.patient.inputs).defaults;
    const levelTimes: readonly TreatmentTime[] = input.patient.levels.map((l) => l.time);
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
      models: [
        {
          id: model.id,
          title: model.title,
          source: model.source.citation,
          approach: result.approach,
          levels: input.patient.levels.length,
          covariates: Object.entries(model.covariates).map(([name, definition]) => ({
            name,
            value: result.covariates[name] ?? Number.NaN,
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
            const declared = model.parameters[p.name];
            return {
              name: p.name,
              description: declared?.description ?? p.name,
              unit: declared?.unit ?? "",
              typical: p.typical,
              individual: p.individual,
            };
          }),
          eta: result.eta ?? null,
          fit: result.levels.map((l, k) => {
            const level = input.patient.levels[k];
            return {
              time: levelTimes[k] ?? { day: 0, clock: "" },
              unit: (level?.concentration ?? level?.belowLimit)?.unit ?? "",
              observed: l.observed ?? null,
              belowLimit: l.belowLimit ?? null,
              typical: l.typical,
              individual: l.individual,
            };
          }),
          intervals: intervals.map((interval, k) => {
            const engine = result.intervals[k];
            if (engine === undefined) throw new Error("R returned fewer intervals than asked.");
            return intervalOutput(interval, engine, targets);
          }),
          warnings: result.warnings,
        },
      ],
    };
    return { output: out, summary: summaryOf(out) };
  },
  // One patient's de-identified values, which the Agent may see (D5, ADR-0002); no Dataset is read.
  agentView: (result) => result,
});
