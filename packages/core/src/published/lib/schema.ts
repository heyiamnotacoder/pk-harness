/**
 * The library's file formats (format 1): a drug file, `library/<drug>/drug.json`,
 * and one file per Published Model, `library/<drug>/<first author>-<year>.json`
 * (milestone 5 spec, D43). Each part of a Published Model says where in its
 * paper it comes from, so a reviewer can check every number.
 */
import { z } from "zod";
import { exposureTarget, quantity } from "../../regimen/index.ts";
import { parseUnit, UnitError, type WrittenDimension } from "../../units/index.ts";
import { derivation } from "./formulas.ts";
import { INPUT_NAMES, type InputName } from "./inputs.ts";
import { inputValue, patientInputs } from "./patient.ts";

/** A drug's or a Published Model's id: lower-case letters, digits and hyphens. */
export const libraryId = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/, "Use lower-case letters, digits and hyphens, such as buelga-2005.");

const text = z.string().trim().min(1);

/** Where something comes from: a citation, with what lets a reader find it. */
export const source = z
  .object({
    citation: text.describe("Authors, title, journal, year, volume and pages."),
    doi: z
      .string()
      .regex(/^10\.\d{4,}\/\S+$/, "A DOI, such as 10.1128/AAC.49.12.4934-4941.2005.")
      .optional(),
    pmid: z.string().regex(/^\d+$/).optional(),
    pmcid: z
      .string()
      .regex(/^PMC\d+$/)
      .optional(),
    url: z.url().optional(),
  })
  .strict();
export type Source = z.output<typeof source>;

/** Where in the paper: a table, figure, equation or page. */
const location = text.describe("Where in the paper, such as Table 4, p. 4937.");

const inputName = z.enum(INPUT_NAMES as [InputName, ...InputName[]]);

const unitText = z.string().trim().min(1);

/** A unit of one of these dimensions, as text. */
const unitOf = (dimensions: readonly WrittenDimension[]) =>
  unitText.superRefine((unit, ctx) => {
    try {
      parseUnit(unit, { expect: dimensions });
    } catch (error) {
      if (!(error instanceof UnitError)) throw error;
      ctx.addIssue({ code: "custom", message: error.message });
    }
  });

/** A Model covariate taken directly from one input. */
const fromInput = z
  .object({
    input: inputName,
    unit: unitText.optional().describe("For a quantity: the unit the Model uses it in."),
    values: z
      .record(z.string(), z.number())
      .optional()
      .describe("For a code or yes-or-no input: the number the Model uses for each value."),
  })
  .strict();

/** A Model covariate computed by a named formula. */
const derived = z
  .object({
    derived: derivation,
    unit: unitText.describe("The unit the Model uses it in."),
  })
  .strict();

export const covariateDefinition = z.union([fromInput, derived]);
export type CovariateDefinition = z.output<typeof covariateDefinition>;

/** A covariate's or input's range in the source population. */
const populationRange = z
  .object({
    of: z.string().min(1).describe("An input or a covariate of the Model."),
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    unit: unitText.optional(),
    basis: z
      .enum(["range", "mean ± 2 SD", "percentiles"])
      .describe(
        "What the bounds are: the reported range, the mean ± 2 SD when only these are reported, or reported percentiles.",
      ),
    reported: text.describe("As the paper reports it, such as 51.5 ± 15.9 years."),
    location,
  })
  .strict();

const population = z
  .object({
    description: text,
    excluded: z.array(text).describe("Who was not studied, in the paper's words."),
    ranges: z.array(populationRange),
  })
  .strict();

const documentedDefault = z
  .object({
    value: inputValue,
    words: text.describe("The paper's own words for the default."),
    location,
  })
  .strict();

const modelUnits = z
  .object({
    time: unitOf(["time"]),
    concentration: unitOf(["concentration"]),
    amount: unitOf(["mass", "amount"]),
  })
  .strict();

const at = z
  .object({
    inputs: patientInputs.optional(),
    covariates: z.record(z.string(), z.number()).optional(),
  })
  .strict()
  .describe(
    "The patient the paper's result is for: patient inputs, or the Model's covariates directly.",
  );

const checked = {
  value: z.number().positive(),
  unit: unitText,
  tolerance: z
    .number()
    .positive()
    .max(0.5)
    .describe("The largest accepted |computed − value| / |value|."),
  location,
  note: text.optional(),
};

/** A result of the paper this transcription must reproduce. */
export const reproduction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("covariate"), name: z.string().min(1), at, ...checked }).strict(),
  z.object({ kind: z.literal("parameter"), name: z.string().min(1), at, ...checked }).strict(),
  z
    .object({
      kind: z.literal("exposure"),
      metric: z
        .enum(["auc24", "cmax", "cmin"])
        .describe("At steady state: AUC over 24 hours, peak or trough."),
      regimen: z
        .object({
          dose: quantity(["mass", "amount"], "A mass unit, such as mg."),
          interval: quantity(["time"], "A time unit, such as h."),
          infusionDuration: quantity(["time"], "A time unit, such as h.").optional(),
        })
        .strict(),
      at,
      ...checked,
    })
    .strict(),
]);
export type Reproduction = z.output<typeof reproduction>;

export const publishedModelFile = z
  .object({
    format: z.literal(1),
    id: libraryId,
    drug: libraryId,
    title: text,
    source: source.extend({ locations: z.record(z.string(), location) }).strict(),
    population,
    covariates: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_.]*$/), covariateDefinition),
    defaults: z.partialRecord(inputName, documentedDefault).default({}),
    units: modelUnits,
    parameters: z
      .record(
        z.string().regex(/^[A-Za-z][A-Za-z0-9_.]*$/),
        z
          .object({
            unit: unitText.describe(
              "A volume, flow, rate constant or time unit; R converts the Model's value to it.",
            ),
            description: text.describe("What it is, such as clearance."),
          })
          .strict(),
      )
      .refine((parameters) => Object.keys(parameters).length > 0, {
        error: "Name at least one of the Model text's parameters, such as cl.",
      })
      .describe("The Model text's PK parameters a patient's estimates are reported for."),
    model: z
      .array(z.string())
      .min(1)
      .describe("The nlmixr2 model text, one line per string, every parameter fixed."),
    reproduces: z.array(reproduction).min(1),
    notes: z.array(text).default([]).describe("Choices made in transcribing it, and why."),
  })
  .strict();
export type PublishedModelFile = z.output<typeof publishedModelFile>;

const sourced = <T extends z.ZodType>(schema: T) =>
  z.object({ target: schema, source, note: text.optional() }).strict();

export const drugFile = z
  .object({
    format: z.literal(1),
    drug: libraryId,
    name: text,
    route: z.enum(["iv-infusion"]),
    targets: z.array(sourced(exposureTarget)).min(1),
    regimens: z
      .object({
        intervals: z.array(quantity(["time"], "A time unit, such as h.")).min(1),
        doseStep: quantity(["mass"], "A mass unit, such as mg."),
        minimumDose: quantity(["mass"], "A mass unit, such as mg."),
        maximumDose: quantity(["mass"], "A mass unit, such as mg."),
        infusion: z
          .object({
            minimumDuration: quantity(["time"], "A time unit, such as h."),
            maximumRate: quantity(["mass/time"], "A dose rate, such as mg/h.").optional(),
          })
          .strict()
          .describe(
            "Each dose runs for the minimum duration, or longer when the maximum rate needs it.",
          ),
        source,
      })
      .strict(),
  })
  .strict();
export type DrugFile = z.output<typeof drugFile>;
