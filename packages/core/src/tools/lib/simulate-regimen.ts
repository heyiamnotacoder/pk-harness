/**
 * The simulate-regimen Tool (M4-1, D42): simulates candidate Regimens from a
 * fitted Model and reports each one's probability of target attainment. The
 * request is checked against the Model here (`regimen`), before R simulates
 * anything; R rebuilds the Model from its Run's model.R through ADR-0007's
 * checker, draws subjects, random effects and, on request, θ from the fit's
 * covariance matrix, solves with rxode2 and returns aggregates only. The
 * concentration bands are the Run's own file.
 */
import { z } from "zod";
import { covariateColumns, type Dataset } from "../../dataset/index.ts";
import {
  describeModel,
  formatModelReference,
  modelReference,
  type ModelInRun,
} from "../../model/index.ts";
import {
  describeRegimen,
  describeTarget,
  duration,
  exposureTarget,
  parameterUncertainty,
  parseAucUnit,
  regimen,
  SIMULATION_LIMITS,
  simulatedPopulation,
  simulationProblems,
  type ExposureTarget,
  type Quantity,
  type SimulatedPopulation,
  type SimulationModel,
} from "../../regimen/index.ts";
import { defineTool } from "../../tool/index.ts";
import { multiplyUnits, parseUnit } from "../../units/index.ts";
import { DEFAULT_SEED, modelRequest } from "./fit-request.ts";
import { readFittedModel } from "./models.ts";
import { readProjectDataset } from "./project-dataset.ts";

/** The Run's own file holding the concentration bands. */
const BANDS_FILE = "concentrations.csv";

const input = z
  .object({
    model: modelReference.describe(
      "The fitted Model to simulate, as a Model reference: a fitting Run's id such as 0007, or 0012/two-cmt for a Candidate Model.",
    ),
    regimens: z
      .array(regimen)
      .min(1)
      .max(SIMULATION_LIMITS.regimens)
      .describe("The candidate Regimens, each named."),
    duration: duration.describe(
      "How long to simulate, from the first dose. Each target's window must end within it.",
    ),
    targets: z
      .array(exposureTarget)
      .min(1)
      .max(SIMULATION_LIMITS.targets)
      .describe("The Exposure Targets, each named."),
    population: simulatedPopulation
      .prefault({})
      .describe("Who is simulated: how many subjects, and their covariates."),
    uncertainty: parameterUncertainty
      .optional()
      .describe(
        "Simulate parameter uncertainty: replicate trials, each with typical values drawn from the fit's covariance matrix. Leave it out to simulate between-subject variability only.",
      ),
    seed: z
      .number()
      .int()
      .min(-(2 ** 31) + 1)
      .max(2 ** 31 - 1)
      .default(DEFAULT_SEED)
      .describe(`The simulation's random seed. Default: ${String(DEFAULT_SEED)}.`),
    timeLimitMinutes: z
      .number()
      .positive()
      .max(24 * 60)
      .default(30)
      .describe("Stop the simulation if it runs longer than this. Default: 30 minutes."),
  })
  .strict();

type Input = z.output<typeof input>;

const percentiles = z.object({
  p5: z.number(),
  p25: z.number(),
  p50: z.number(),
  p75: z.number(),
  p95: z.number(),
});

const engineResult = z.object({
  regimens: z.array(
    z.object({
      name: z.string(),
      doses: z.number().int(),
      targets: z.array(
        z.object({
          name: z.string(),
          attainment: z.array(
            z.object({
              mic: z.number().nullish(),
              probability: z.number(),
              lower: z.number().nullish(),
              upper: z.number().nullish(),
            }),
          ),
          exposure: percentiles.nullish(),
        }),
      ),
    }),
  ),
  bands: z.string(),
  excludedSubjects: z.number().int(),
});

const quantityOut = z.object({ value: z.number(), unit: z.string() });

const output = z.object({
  /** The Model simulated. */
  model: z.object({
    reference: z.string(),
    label: z.string().nullable(),
    description: z.string(),
    custom: z.boolean(),
  }),
  /** How the simulation ran. */
  settings: z.object({
    subjects: z.number().int(),
    /** Replicate trials with parameter uncertainty; null when only between-subject variability was simulated. */
    replicates: z.number().int().nullable(),
    seed: z.number().int(),
    duration: quantityOut,
    /** none (the Model has no covariates), dataset (resampled) or stated. */
    covariates: z.enum(["none", "dataset", "stated"]),
    /** Dataset subjects left out of resampling for a missing covariate. */
    excludedSubjects: z.number().int(),
  }),
  /** Units of the concentration bands file (the Model's): its time and concentrations. */
  units: z.object({ time: z.string(), concentration: z.string() }),
  regimens: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      doses: z.number().int(),
      targets: z.array(
        z.object({
          name: z.string(),
          description: z.string(),
          /**
           * The probability of target attainment: the share of simulated
           * subjects that met the target, pooled over replicates, with the
           * 5th and 95th percentiles of each replicate's share under
           * uncertainty. One entry per MIC for MIC targets (mic null otherwise).
           */
          attainment: z.array(
            z.object({
              mic: quantityOut.nullable(),
              probability: z.number(),
              interval: z.object({ lower: z.number(), upper: z.number() }).nullable(),
            }),
          ),
          /** Percentiles of the exposure metric over every simulated subject; null for time above each MIC. */
          exposure: z
            .object({ metric: z.string(), unit: z.string() })
            .extend(percentiles.shape)
            .nullable(),
        }),
      ),
    }),
  ),
  /** The Run's own file with each Regimen's concentration percentiles over time. */
  bands: z.string(),
});

/** The output of the simulate-regimen Tool. */
export type SimulateRegimenOutput = z.output<typeof output>;

const canonical = (unit: string) =>
  parseUnit(unit, { expect: ["mass", "amount", "time", "concentration"] }).symbol;
const inCanonical = (q: Quantity) => ({ value: q.value, unit: canonical(q.unit) });

/** The fitted Model and what the simulation needs of it. */
interface SimulatedModel {
  readonly model: ModelInRun;
  readonly units: NonNullable<ModelInRun["units"]>;
  /** The Model's code with its final estimates. */
  readonly code: string;
  /** Each covariate column the Model uses and its name in the Model's code. */
  readonly covariates: readonly { readonly model: string; readonly column: string }[];
}

async function modelToSimulate(
  project: Parameters<typeof readFittedModel>[0],
  reference: string,
  dataset: Dataset,
  checkCustomModel: (code: string) => Promise<string[]>,
): Promise<SimulatedModel> {
  const model = await readFittedModel(project, reference);
  if (model.files.model === null) {
    throw new Error(
      `The Run that fitted Model ${reference} did not keep its code, so it cannot be rebuilt.`,
    );
  }
  if (model.units === null) {
    throw new Error(
      `The Run that fitted Model ${reference} does not state its units, so it cannot be simulated.`,
    );
  }
  const code = await project.readText(model.files.model);
  const covariates =
    model.specification === null
      ? (await checkCustomModel(code)).map((column) => ({ model: column, column }))
      : modelRequest(dataset, model.specification).covariateColumns.map((column, index) => ({
          model: `cov${String(index + 1)}`,
          column,
        }));
  return { model, units: model.units, code, covariates };
}

/** The Model as `regimen` checks a request against it. */
function simulationModel(simulated: SimulatedModel, dataset: Dataset): SimulationModel {
  const unitOf = (column: string) =>
    dataset.columns.find((c) => c.name === column)?.unit?.symbol ?? null;
  const spec = simulated.model.specification;
  return {
    intravenous: spec === null ? null : spec.structure.absorption === undefined,
    units: simulated.units,
    covariates: simulated.covariates.map(({ column }) => ({ column, unit: unitOf(column) })),
    covarianceKept: simulated.model.files.covariance !== null,
  };
}

/** The population as R takes it. */
function populationFor(
  population: SimulatedPopulation,
  simulated: SimulatedModel,
  dataset: Dataset,
) {
  const { covariates } = population;
  if (covariates === undefined)
    return { subjects: population.subjects, covariates: { kind: "none" } };
  if (covariates === "dataset") {
    const columns = ["ID", ...simulated.covariates.map((c) => c.column)];
    return {
      subjects: population.subjects,
      covariates: {
        kind: "dataset",
        data: Object.fromEntries(columns.map((column) => [column, dataset.values[column] ?? []])),
      },
    };
  }
  return {
    subjects: population.subjects,
    covariates: {
      kind: "stated",
      values: simulated.covariates.map(({ model, column }) => {
        const value = covariates[column];
        const columnUnit = dataset.columns.find((c) => c.name === column)?.unit?.symbol ?? null;
        return typeof value === "number" || value === undefined
          ? { model, value: value ?? null, unit: null, columnUnit }
          : { model, value: value.value, unit: parseUnit(value.unit).symbol, columnUnit };
      }),
    },
  };
}

/** The unit a target's exposure is reported in, and the metric's name. */
function exposureOf(
  target: ExposureTarget,
): { metric: string; concentration: string; time: string | null } | null {
  switch (target.metric) {
    case "auc": {
      const bound = target.minimum ?? target.maximum;
      if (bound === undefined) return null;
      const unit = parseAucUnit(bound.unit);
      return { metric: "AUC", concentration: unit.concentration.symbol, time: unit.time.symbol };
    }
    case "cmax":
    case "cmin": {
      const bound = target.minimum ?? target.maximum;
      if (bound === undefined) return null;
      return {
        metric: target.metric === "cmax" ? "Cmax" : "Cmin",
        concentration: canonical(bound.unit),
        time: null,
      };
    }
    case "time-above":
      return null;
    case "time-above-mic":
      return null;
    default: {
      const mic = target.mics[0];
      if (mic === undefined) return null;
      const metric =
        target.metric === "auc-mic" ? "AUC" : target.metric === "cmax-mic" ? "Cmax" : "Cmin";
      return {
        metric,
        concentration: canonical(mic.unit),
        time: target.metric === "auc-mic" ? "h" : null,
      };
    }
  }
}

/** A target as R takes it: canonical units, the window spelled out, AUC units split. */
function targetFor(target: ExposureTarget) {
  const window =
    target.window === undefined || typeof target.window === "string"
      ? { kind: target.window ?? "last-interval" }
      : { kind: "range", from: inCanonical(target.window.from), to: inCanonical(target.window.to) };
  const exposure = exposureOf(target);
  const base = {
    name: target.name,
    metric: target.metric,
    window,
    unboundFraction: target.unboundFraction ?? 1,
    exposureUnit:
      exposure === null ? null : { concentration: exposure.concentration, time: exposure.time },
  };
  switch (target.metric) {
    case "auc": {
      const bound = (q: Quantity | undefined) => {
        if (q === undefined) return null;
        const unit = parseAucUnit(q.unit);
        return { value: q.value, concentration: unit.concentration.symbol, time: unit.time.symbol };
      };
      return { ...base, minimum: bound(target.minimum), maximum: bound(target.maximum) };
    }
    case "cmax":
    case "cmin":
      return {
        ...base,
        minimum: target.minimum === undefined ? null : inCanonical(target.minimum),
        maximum: target.maximum === undefined ? null : inCanonical(target.maximum),
      };
    case "time-above":
      return {
        ...base,
        concentration: inCanonical(target.concentration),
        minimumPercent: target.minimumPercent,
      };
    case "time-above-mic":
      return { ...base, mics: target.mics.map(inCanonical), minimumPercent: target.minimumPercent };
    default:
      return { ...base, mics: target.mics.map(inCanonical), minimumRatio: target.minimumRatio };
  }
}

/** The exposure metric's unit for people: "h*mg/L" for an AUC, as NCA writes it. */
function exposureUnit(target: ExposureTarget): { metric: string; unit: string } {
  if (target.metric === "time-above") return { metric: "time above", unit: "%" };
  const exposure = exposureOf(target);
  if (exposure === null) return { metric: target.metric, unit: "" };
  const concentration = parseUnit(exposure.concentration, { expect: ["concentration"] });
  const unit =
    exposure.time === null
      ? concentration.symbol
      : multiplyUnits(parseUnit(exposure.time, { expect: ["time"] }), concentration).symbol;
  return { metric: exposure.metric, unit };
}

function micsOf(target: ExposureTarget): readonly Quantity[] | null {
  return "mics" in target ? target.mics : null;
}

function outputOf(
  input: Input,
  simulated: SimulatedModel,
  result: z.output<typeof engineResult>,
): SimulateRegimenOutput {
  const fitted = simulated.model.fittedModel;
  const covariates = input.population.covariates;
  return {
    model: {
      reference: formatModelReference(simulated.model.reference),
      label: fitted.label,
      description:
        simulated.model.specification === null
          ? fitted.description
          : describeModel(simulated.model.specification),
      custom: fitted.custom,
    },
    settings: {
      subjects: input.population.subjects,
      replicates: input.uncertainty?.replicates ?? null,
      seed: input.seed,
      duration: input.duration,
      covariates:
        covariates === undefined ? "none" : covariates === "dataset" ? "dataset" : "stated",
      excludedSubjects: result.excludedSubjects,
    },
    units: { time: simulated.units.time, concentration: simulated.units.concentration },
    regimens: input.regimens.map((r, k) => {
      const engine = result.regimens[k];
      if (engine?.name !== r.name) throw new Error("R returned the Regimens in another order.");
      return {
        name: r.name,
        description: describeRegimen(r),
        doses: engine.doses,
        targets: input.targets.map((target, j) => {
          const evaluated = engine.targets[j];
          if (evaluated?.name !== target.name)
            throw new Error("R returned the targets in another order.");
          const mics = micsOf(target);
          return {
            name: target.name,
            description: describeTarget(target),
            attainment: evaluated.attainment.map((a, i) => ({
              mic: mics === null ? null : (mics[i] ?? null),
              probability: a.probability,
              interval:
                a.lower === undefined ||
                a.lower === null ||
                a.upper === undefined ||
                a.upper === null
                  ? null
                  : { lower: a.lower, upper: a.upper },
            })),
            exposure:
              evaluated.exposure === undefined || evaluated.exposure === null
                ? null
                : { ...exposureUnit(target), ...evaluated.exposure },
          };
        }),
      };
    }),
    bands: BANDS_FILE,
  };
}

/** "q12h 40%, q8h 62% for auc24": each Regimen's PTA of the first target (at its first MIC). */
function summaryLine(output: SimulateRegimenOutput): string {
  const first =
    output.settings.replicates === null
      ? ""
      : ` × ${String(output.settings.replicates)} replicates`;
  const target = output.regimens[0]?.targets[0]?.name ?? "";
  const ptas = output.regimens
    .map((r) => {
      const p = r.targets[0]?.attainment[0]?.probability;
      return `${r.name} ${p === undefined ? "–" : `${(100 * p).toFixed(1)}%`}`;
    })
    .join(", ");
  return `Simulation of Model ${output.model.reference}, ${String(output.settings.subjects)} subjects${first}: PTA for ${target}: ${ptas}`;
}

export const simulateRegimen = defineTool({
  name: "simulate-regimen",
  description:
    "Simulate candidate Regimens (dose, interval, number of doses, loading dose, infusion duration) from a fitted Model, by Model reference, with between-subject variability and, on request, parameter uncertainty from the fit's covariance matrix (replicate trials). The population's covariates are resampled from the Dataset's subjects or stated for every covariate the Model uses. For each Regimen and Exposure Target (AUC, Cmax or Cmin within a range; time above a concentration; AUC/MIC, Cmax/MIC, Cmin/MIC or time above the MIC at each of several MICs; over the last dosing interval, the last 24 hours or a stated window; optionally on unbound concentrations) reports the probability of target attainment (with the 5th–95th percentile range across replicates under uncertainty) and the exposure metric's 5th, 25th, 50th, 75th and 95th percentiles. Residual error is not simulated. Every Regimen is simulated with the same subjects. Not for clinical use.",
  version: "0.1.0",
  input,
  output,
  async execute(input, { project, r, signal }) {
    const { dataset, fingerprint } = await readProjectDataset(project);
    const checkCustomModel = async (code: string) => {
      const checked = z
        .object({ refused: z.string().nullable(), columns: z.array(z.string()) })
        .parse(
          await r.call("check_custom_model", {
            code,
            columns: covariateColumns(dataset),
          }),
        );
      if (checked.refused !== null) {
        throw new Error(
          `The fitted Model's code (model.R) did not pass the Custom Model check, so it is not simulated: ${checked.refused}`,
        );
      }
      return checked.columns;
    };
    const simulated = await modelToSimulate(project, input.model, dataset, checkCustomModel);
    const problems = simulationProblems(input, simulationModel(simulated, dataset));
    if (
      simulated.covariates.length > 0 &&
      fingerprint !== simulated.model.fittedModel.datasetFingerprint
    ) {
      problems.push(
        `The Project's Dataset has changed since Model ${input.model} was fitted, so its covariates cannot be taken from it. Fit the Model again to the current Dataset first.`,
      );
    }
    if (problems.length > 0) {
      throw new Error(["This simulation cannot run:", ...problems.map((p) => `- ${p}`)].join("\n"));
    }

    const raw = await r.call(
      "simulate_regimen",
      {
        modelCode: simulated.code,
        covariates: simulated.covariates,
        structure: simulated.model.specification?.structure ?? null,
        units: simulated.units,
        regimens: input.regimens.map((r) => ({
          name: r.name,
          dose: inCanonical(r.dose),
          interval: inCanonical(r.interval),
          doses: r.doses ?? null,
          loadingDose: r.loadingDose === undefined ? null : inCanonical(r.loadingDose),
          infusionDuration:
            r.infusionDuration === undefined ? null : inCanonical(r.infusionDuration),
        })),
        duration: inCanonical(input.duration),
        targets: input.targets.map(targetFor),
        population: populationFor(input.population, simulated, dataset),
        uncertainty: input.uncertainty ?? null,
        covariance:
          input.uncertainty === undefined || simulated.model.files.covariance === null
            ? null
            : await project.readText(simulated.model.files.covariance),
        seed: input.seed,
      },
      { timeoutMs: input.timeLimitMinutes * 60_000, ...(signal === undefined ? {} : { signal }) },
    );
    const result = engineResult.parse(raw);
    const out = outputOf(input, simulated, result);
    return {
      output: out,
      summary: summaryLine(out),
      datasetFingerprint: fingerprint,
      runFiles: [{ name: BANDS_FILE, content: result.bands }],
    };
  },
  // Aggregates over at least 100 simulated subjects; no Dataset record and no
  // subject's covariates (ADR-0002). The bands stay in the Run's file.
  agentView: (result) => result,
});
