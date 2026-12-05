import { z } from "zod";
import { DATASET_ORIGINS, DOSE_ROUTES } from "../../dataset/index.ts";
import { PROJECT_LAYOUT } from "../../project/index.ts";
import { defineTool } from "../../tool/index.ts";
import { readProjectDataset } from "./project-dataset.ts";
import { PROFILE_BASES, selectProfileRecords } from "./profile-records.ts";

/** Where the latest Profile's plots are saved; each Profile Run replaces them. */
export const PROFILE_PLOTS = {
  mean: `${PROJECT_LAYOUT.profile}/mean-concentration-time.svg`,
  individual: `${PROJECT_LAYOUT.profile}/individual-concentration-time.svg`,
} as const;

/** The columns the R engine reads records from for sampling times and plots. */
const RECORD_COLUMNS = ["ID", "TIME", "DV", "EVID", "MDV", "BLQ"] as const;

const input = z.object({}).strict();

const value = z.number().nullable();

const statistics = z.object({
  n: z.number().int(),
  mean: value,
  sd: value,
  geometricMean: value,
  /** Arithmetic CV%: 100 · SD / mean. */
  cv: value,
  /** Geometric CV%: 100 · √(e^(SD of ln values)² − 1). */
  geometricCv: value,
  median: value,
  min: value,
  max: value,
});

const countRange = z.object({ min: z.number().int(), max: z.number().int() });
const valueRange = z.object({ min: value, max: value });

const samplingTimes = z.object({
  /** Times of observation records, BLQ ones included. */
  time: valueRange,
  /** Times of observation records after each subject's latest dose before them. */
  timeAfterDose: valueRange,
});

const column = z.object({
  name: z.string(),
  /** Null for columns that hold codes or identifiers. */
  unit: z.string().nullable(),
  /** Which records the column is described over (see PROFILE_BASES). */
  basis: z.enum(PROFILE_BASES),
  /** How many records (or subjects, for a covariate) that basis holds. */
  records: z.number().int(),
  /** How many of those have no value. */
  missing: z.number().int(),
  /** Over the values present, in the column's unit; null for code columns. DV leaves BLQ records out. */
  statistics: statistics.nullable(),
  /** For covariates, whether any subject has more than one value; null for standard columns. */
  timeVarying: z.boolean().nullable(),
});

const output = z.object({
  origin: z.enum(DATASET_ORIGINS),
  route: z.enum(DOSE_ROUTES).nullable(),
  records: z.number().int(),
  subjects: z.number().int(),
  doses: z.number().int(),
  /** Observation records, including those below the limit of quantification. */
  observations: z.number().int(),
  /** Observation records below the lower limit of quantification. */
  blq: z.number().int(),
  /** The fewest and most observations and doses any one subject has. */
  perSubject: z.object({ observations: countRange, doses: countRange }),
  columns: z.array(column),
  samplingTimes: samplingTimes.extend({ unit: z.string() }),
  /** Project-relative paths of the concentration–time plots, for the user. */
  plots: z.object({ mean: z.string(), individual: z.string() }),
});

/** A Dataset Profile: the aggregate view of a Dataset that the Agent may see (ADR-0002). */
export type DatasetProfile = z.output<typeof output>;

/** What the pkharness R engine's `profile` method returns. */
const engineResult = z.object({
  statistics: z.array(statistics),
  samplingTimes,
  plots: z.object({ mean: z.string(), individual: z.string() }),
});

export const profileDataset = defineTool({
  name: "profile-dataset",
  description:
    "Profile the Project's Dataset: its structure and units; the numbers of records, subjects, doses, observations and BLQ observations, and per subject; missing values and summary statistics per column (n, mean, SD, geometric mean, CV%, median, range), concentrations without BLQ records, doses over dose records and covariates over subjects; and the range of sampling times and of times after dose. Saves mean and individual concentration–time plots in the Project for the user. Aggregates only, never row-level values.",
  version: "0.1.0",
  input,
  output,
  async execute(_input, { project, r, signal }) {
    const { dataset, fingerprint } = await readProjectDataset(project);
    const selected = selectProfileRecords(dataset);
    const unitOf = (name: string) => {
      const unit = selected.columns.find((c) => c.name === name)?.unit;
      if (unit === undefined || unit === null)
        throw new Error(`The Dataset's ${name} column has no unit.`);
      return unit;
    };
    const units = { time: unitOf("TIME"), concentration: unitOf("DV") };
    const summarised = selected.columns.flatMap((c) => (c.values === null ? [] : [c.values]));
    const raw = await r.call(
      "profile",
      {
        statistics: summarised,
        records: Object.fromEntries(
          RECORD_COLUMNS.map((name) => [name, dataset.values[name] ?? []]),
        ),
        units,
      },
      signal === undefined ? {} : { signal },
    );
    const result = engineResult.parse(raw);
    if (result.statistics.length !== summarised.length) {
      throw new Error("The R engine returned statistics for the wrong number of columns.");
    }
    const statisticsOf = [...result.statistics];
    const columns = selected.columns.map(({ values, ...described }) => ({
      ...described,
      statistics: values === null ? null : (statisticsOf.shift() ?? null),
    }));
    const { records, subjects, doses, observations, blq, perSubject } = selected;
    const belowLimit = blq > 0 ? ` (${String(blq)} BLQ)` : "";
    return {
      output: {
        origin: dataset.origin,
        route: dataset.route,
        records,
        subjects,
        doses,
        observations,
        blq,
        perSubject,
        columns,
        samplingTimes: { unit: units.time, ...result.samplingTimes },
        plots: PROFILE_PLOTS,
      },
      summary: `Profile of ${String(subjects)} subjects, ${String(doses)} doses and ${String(observations)} observations${belowLimit}; plots in ${PROJECT_LAYOUT.profile}/`,
      files: [
        { path: PROFILE_PLOTS.mean, content: result.plots.mean },
        { path: PROFILE_PLOTS.individual, content: result.plots.individual },
      ],
      datasetFingerprint: fingerprint,
    };
  },
  // The Profile holds aggregates only, and names its plots by path (ADR-0002).
  agentView: (profile) => profile,
});
