/**
 * How long each infusion in a Dataset ran, the one rule every Tool that reads
 * infusions follows (nca and the fitting Tools): each dose's own duration
 * from the Dataset's DUR column or, when it has none, one infusionDuration
 * for every dose; never both.
 */
import { datasetUnits, type Dataset, type DoseRoute } from "../../dataset/index.ts";

/** Each record's infusion duration (null off dose records), or why it is unknown. */
export interface InfusionDurations {
  /** One value per record, for R's DUR column; null when the doses are not infusions or a problem stops it. */
  readonly durations: readonly (number | null)[] | null;
  /** Why the durations cannot be known or do not apply, as sentences for the user and the Agent. */
  readonly problems: readonly string[];
}

/**
 * The infusion durations of a Dataset whose doses are given by `route`: from
 * its DUR column, else from `infusionDuration`. Doses that are not
 * infusions take no duration, so a DUR above 0 on one, or an
 * infusionDuration, is a problem.
 */
export function infusionDurations(
  dataset: Dataset,
  route: DoseRoute | null,
  infusionDuration: number | undefined,
): InfusionDurations {
  const evid = dataset.values.EVID ?? [];
  const durations = dataset.values.DUR;
  const onDoses = (durations ?? []).filter((_, i) => evid[i] === 1);
  if (route !== "iv-infusion") {
    const problems = [
      ...(infusionDuration === undefined
        ? []
        : ["infusionDuration applies to iv-infusion doses only."]),
      ...(onDoses.some((d) => (d ?? 0) > 0)
        ? [
            `The Dataset's DUR column gives infusion durations, but its doses are ${route === null ? "recorded with no route" : `given as ${route}`}: use the iv-infusion route, or import the Dataset again without DUR.`,
          ]
        : []),
    ];
    return { durations: null, problems };
  }
  if (durations === undefined) {
    if (infusionDuration === undefined) {
      return {
        durations: null,
        problems: [
          `An iv-infusion Dataset without a DUR column needs infusionDuration: each infusion's duration, in ${datasetUnits(dataset).time.symbol}.`,
        ],
      };
    }
    return { durations: evid.map((e) => (e === 1 ? infusionDuration : null)), problems: [] };
  }
  if (infusionDuration !== undefined) {
    return {
      durations: null,
      problems: ["The Dataset gives each infusion's duration in DUR: leave infusionDuration out."],
    };
  }
  const unknown = onDoses.filter((d) => (d ?? 0) <= 0).length;
  if (unknown === 0) return { durations, problems: [] };
  return {
    durations: null,
    problems: [
      `${String(unknown)} dose ${unknown === 1 ? "record has" : "records have"} no DUR above 0, so how long the infusion ran is unknown: give it in the file's DUR column and import the Dataset again.`,
    ],
  };
}
