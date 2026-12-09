/**
 * The published-models Tool (M5-1, D17, D43): the Published Model library as
 * the user and the Agent read it before dosing. Without a drug, the drugs
 * and their Models; with one, its targets with their sources, its practical
 * Regimens and each Published Model with its source, population, the inputs
 * it asks for, its covariates (Derived Covariates with their formulas), its
 * documented defaults and the paper's results it reproduces. Runs no R
 * unless asked to reproduce those results, which R computes and compares
 * (ADR-0001). Reads no Dataset, so it runs in any Project.
 */
import { z } from "zod";
import {
  describeCovariate,
  describeRange,
  describeReproduction,
  loadLibrary,
  reproductionUnit,
  source,
  withDefaults,
  type CovariateDefinition,
  type LibraryDrug,
  type PublishedModel,
  type Reproduction,
} from "../../published/index.ts";
import {
  describeQuantity as show,
  describeTarget,
  parseAucUnit,
  type Quantity,
} from "../../regimen/index.ts";
import { defineTool, type ToolContext } from "../../tool/index.ts";
import { parseUnit } from "../../units/index.ts";

const input = z
  .object({
    drug: z
      .string()
      .min(1)
      .optional()
      .describe("A drug in the library, such as vancomycin. Leave out to list the drugs."),
    reproduce: z
      .boolean()
      .default(false)
      .describe(
        "Compute, in R, each paper result the drug's Published Models must reproduce, and compare it with the paper's. Takes seconds per Model.",
      ),
  })
  .strict();

const quantity = z.object({ value: z.number(), unit: z.string() });

const reproductionResult = z.object({
  description: z.string(),
  expected: quantity,
  tolerance: z.number(),
  location: z.string(),
  /** Present when asked to reproduce: R's value, its relative difference and whether it is within tolerance. */
  computed: z.number().optional(),
  relativeDifference: z.number().optional(),
  passed: z.boolean().optional(),
});

const modelOutput = z.object({
  id: z.string(),
  title: z.string(),
  source: source.extend({ locations: z.record(z.string(), z.string()) }),
  population: z.object({
    description: z.string(),
    excluded: z.array(z.string()),
    ranges: z.array(z.string()),
  }),
  inputs: z.array(z.string()),
  covariates: z.array(z.string()),
  defaults: z.array(
    z.object({ input: z.string(), value: z.unknown(), words: z.string(), location: z.string() }),
  ),
  units: z.object({ time: z.string(), concentration: z.string(), amount: z.string() }),
  model: z.array(z.string()),
  notes: z.array(z.string()),
  reproduces: z.array(reproductionResult),
});

const output = z.object({
  /** SHA-256 of the library files read. */
  library: z.string(),
  drugs: z.array(z.object({ drug: z.string(), name: z.string(), models: z.array(z.string()) })),
  drug: z
    .object({
      drug: z.string(),
      name: z.string(),
      route: z.string(),
      targets: z.array(z.object({ description: z.string(), source, note: z.string().optional() })),
      regimens: z.object({
        intervals: z.array(z.string()),
        doses: z.string(),
        infusion: z.string(),
        source,
      }),
      models: z.array(modelOutput),
      reproduced: z.boolean(),
    })
    .nullable(),
});

/** The output of the published-models Tool. */
export type PublishedModelsOutput = z.output<typeof output>;

/** A quantity with its unit as R takes it: a canonical symbol. */
const canonical = (q: Quantity): Quantity => ({ value: q.value, unit: parseUnit(q.unit).symbol });

/** A check as R takes it: the patient with documented defaults, and units in canonical symbols. */
function engineCheck(model: PublishedModel, check: Reproduction): unknown {
  const patient = check.at.inputs;
  const at =
    patient === undefined
      ? check.at
      : {
          inputs: Object.fromEntries(
            Object.entries(withDefaults(model, patient)).map(([name, value]) => [
              name,
              typeof value === "object" ? canonical(value) : value,
            ]),
          ),
        };
  if (check.kind !== "exposure") {
    return {
      ...check,
      at,
      unit: parseUnit(check.unit).symbol,
      modelUnit: reproductionUnit(model, check),
    };
  }
  const units =
    check.metric === "auc24"
      ? (() => {
          const auc = parseAucUnit(check.unit);
          return { aucUnit: { concentration: auc.concentration.symbol, time: auc.time.symbol } };
        })()
      : { unit: parseUnit(check.unit, { expect: ["concentration"] }).symbol };
  return {
    ...check,
    ...units,
    at,
    regimen: {
      dose: canonical(check.regimen.dose),
      interval: canonical(check.regimen.interval),
      ...(check.regimen.infusionDuration === undefined
        ? {}
        : { infusionDuration: canonical(check.regimen.infusionDuration) }),
    },
  };
}

/** A covariate definition with its units, and its formula's, in canonical symbols, for R. */
function engineCovariate(definition: CovariateDefinition): unknown {
  if (!("derived" in definition)) {
    return definition.unit === undefined
      ? definition
      : { ...definition, unit: parseUnit(definition.unit).symbol };
  }
  const derived = definition.derived;
  return {
    unit: parseUnit(definition.unit).symbol,
    derived:
      derived.formula !== "cockcroft-gault"
        ? derived
        : {
            ...derived,
            ...(derived.creatinineFloor === undefined
              ? {}
              : { creatinineFloor: canonical(derived.creatinineFloor) }),
            ...(derived.maximum === undefined ? {} : { maximum: canonical(derived.maximum) }),
          },
  };
}

const engineResults = z.array(
  z.object({ computed: z.number(), relativeDifference: z.number(), passed: z.boolean() }),
);

async function reproduceModel(model: PublishedModel, r: ToolContext["r"]) {
  const raw = await r.call("reproduce_published_model", {
    code: model.code,
    units: {
      time: parseUnit(model.units.time).symbol,
      concentration: parseUnit(model.units.concentration).symbol,
      amount: parseUnit(model.units.amount).symbol,
    },
    covariates: Object.fromEntries(
      Object.entries(model.covariates).map(([name, d]) => [name, engineCovariate(d)]),
    ),
    checks: model.reproduces.map((check) => engineCheck(model, check)),
  });
  return engineResults.parse(raw);
}

async function describeModel(model: PublishedModel, context: ToolContext, reproduce: boolean) {
  const results = reproduce ? await reproduceModel(model, context.r) : undefined;
  return {
    id: model.id,
    title: model.title,
    source: model.source,
    population: {
      description: model.population.description,
      excluded: model.population.excluded,
      ranges: model.population.ranges.map(describeRange),
    },
    inputs: [...model.inputs],
    covariates: Object.entries(model.covariates).map(([name, d]) => describeCovariate(name, d)),
    defaults: Object.entries(model.defaults).map(([input, d]) => ({
      input,
      value: d.value,
      words: d.words,
      location: d.location,
    })),
    units: model.units,
    model: model.model,
    notes: model.notes,
    reproduces: model.reproduces.map((check, index) => ({
      description: describeReproduction(check),
      expected: { value: check.value, unit: check.unit },
      tolerance: check.tolerance,
      location: check.location,
      ...(results?.[index] ?? {}),
    })),
  };
}

async function describeDrug(drug: LibraryDrug, context: ToolContext, reproduce: boolean) {
  const { regimens } = drug;
  const rate = regimens.infusion.maximumRate;
  const models = [];
  for (const model of drug.models) models.push(await describeModel(model, context, reproduce));
  return {
    drug: drug.drug,
    name: drug.name,
    route: drug.route,
    targets: drug.targets.map((t) => ({
      description: describeTarget(t.target),
      source: t.source,
      ...(t.note === undefined ? {} : { note: t.note }),
    })),
    regimens: {
      intervals: regimens.intervals.map(show),
      doses: `${show(regimens.minimumDose)} to ${show(regimens.maximumDose)} in steps of ${show(regimens.doseStep)}`,
      infusion:
        rate === undefined
          ? `each dose over ${show(regimens.infusion.minimumDuration)}`
          : `each dose over ${show(regimens.infusion.minimumDuration)}, or longer to stay at or below ${show(rate)}`,
      source: regimens.source,
    },
    models,
    reproduced: reproduce,
  };
}

export const publishedModels = defineTool({
  name: "published-models",
  description:
    "Read the Published Model library before dosing a TDM drug: without a drug, the drugs and their Published Models; with a drug, its therapeutic targets with their sources, its practical dosing intervals and doses, and each Published Model with its source, the population it was built on (with ranges), the patient inputs it asks for, its covariates and how each is derived, the defaults its paper documents, and the paper's results it reproduces. With reproduce, R computes those results and compares them with the paper's.",
  version: "0.1.0",
  input,
  output,
  async execute(input, context) {
    const library = await loadLibrary(context.library);
    const drugs = library.drugs.map((d) => ({
      drug: d.drug,
      name: d.name,
      models: d.models.map((m) => m.id),
    }));
    if (input.drug === undefined) {
      return {
        output: { library: library.fingerprint, drugs, drug: null },
        summary: `The library holds ${String(drugs.length)} drug${drugs.length === 1 ? "" : "s"}: ${drugs.map((d) => d.drug).join(", ")}`,
      };
    }
    const drug = library.drug(input.drug);
    if (drug === undefined) {
      throw new Error(
        `The library has no drug "${input.drug}"; it holds ${drugs.map((d) => d.drug).join(", ")}.`,
      );
    }
    const described = await describeDrug(drug, context, input.reproduce);
    const failed = described.models.flatMap((m) =>
      m.reproduces.filter((r) => r.passed === false).map((r) => `${m.id}: ${r.description}`),
    );
    const checks = described.models.reduce((n, m) => n + m.reproduces.length, 0);
    const summary = !input.reproduce
      ? `${drug.name}: ${String(drug.models.length)} Published Model${drug.models.length === 1 ? "" : "s"}`
      : failed.length === 0
        ? `${drug.name}: every one of ${String(checks)} paper results reproduced`
        : `${drug.name}: ${String(failed.length)} of ${String(checks)} paper results not reproduced`;
    return { output: { library: library.fingerprint, drugs, drug: described }, summary };
  },
  agentView: (result) => result,
});
