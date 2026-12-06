// Which records each column of a Dataset Profile describes, and the counts of
// records and subjects. Choosing and counting records is bookkeeping (see
// docs/ARCHITECTURE.md, "Where numbers come from"); every statistic is
// computed from these selections in R.
import { summarizeDataset, type Dataset, type StandardColumn } from "../../dataset/index.ts";

/**
 * Which records a column's statistics and missing values describe:
 * - `records`: every record;
 * - `observation-records`: records with EVID 0, observed or not; statistics
 *   use the observed ones (MDV 0) and leave out values below the limit of
 *   quantification (stored as 0);
 * - `dose-records`: records with EVID 1;
 * - `blq-records`: observations below the limit of quantification;
 * - `subjects`: one value per subject, its first recorded one.
 */
export const PROFILE_BASES = [
  "records",
  "observation-records",
  "dose-records",
  "blq-records",
  "subjects",
] as const;
export type ProfileBasis = (typeof PROFILE_BASES)[number];
type RecordBasis = Exclude<ProfileBasis, "subjects">;

/**
 * How each standard column is described: over which records, and whether it
 * gets statistics (code and identifier columns get missing values only). Any
 * other column is a covariate, described over subjects.
 */
const STANDARD_DESCRIPTIONS: Readonly<
  Record<StandardColumn, { readonly basis: RecordBasis; readonly statistics: boolean }>
> = {
  ID: { basis: "records", statistics: false },
  TIME: { basis: "records", statistics: true },
  DV: { basis: "observation-records", statistics: true },
  AMT: { basis: "dose-records", statistics: true },
  EVID: { basis: "records", statistics: false },
  MDV: { basis: "records", statistics: false },
  CMT: { basis: "records", statistics: false },
  DUR: { basis: "dose-records", statistics: true },
  BLQ: { basis: "records", statistics: false },
  LLOQ: { basis: "blq-records", statistics: true },
};

function standardDescription(name: string) {
  return Object.hasOwn(STANDARD_DESCRIPTIONS, name)
    ? STANDARD_DESCRIPTIONS[name as StandardColumn]
    : undefined;
}

/** One column as TypeScript describes it, with the values R is to summarise. */
export interface ColumnSelection {
  readonly name: string;
  readonly unit: string | null;
  readonly basis: ProfileBasis;
  /** How many records (or subjects) the basis holds. */
  readonly total: number;
  /** How many of those have no value. */
  readonly missing: number;
  /** The values to summarise, or null for a code column. */
  readonly values: readonly number[] | null;
  /** For covariates: whether any subject has more than one value. Null for standard columns. */
  readonly timeVarying: boolean | null;
}

export interface CountRange {
  readonly min: number;
  readonly max: number;
}

/** What TypeScript works out for a Profile before R computes its statistics. */
export interface ProfileSelection {
  readonly records: number;
  readonly subjects: number;
  readonly doses: number;
  /** Observation records (EVID 0, MDV 0), BLQ ones included. */
  readonly observations: number;
  /** Observation records below the limit of quantification. */
  readonly blq: number;
  readonly perSubject: { readonly observations: CountRange; readonly doses: CountRange };
  readonly columns: readonly ColumnSelection[];
}

/** The fewest and most of a count across subjects; 0 and 0 without subjects. */
function countRange(counts: readonly number[]): CountRange {
  let min = Number.POSITIVE_INFINITY;
  let max = 0;
  for (const count of counts) {
    if (count < min) min = count;
    if (count > max) max = count;
  }
  return { min: counts.length === 0 ? 0 : min, max };
}

/** Choose and count the records each part of the Profile describes. */
export function selectProfileRecords(dataset: Dataset): ProfileSelection {
  const column = (name: string) => dataset.values[name] ?? [];
  const ids = column("ID");
  const evids = column("EVID");
  const mdvs = column("MDV");
  const blqs = column("BLQ");
  const rows = ids.map((_, row) => row);
  const isObserved = (row: number) => evids[row] === 0 && mdvs[row] === 0;
  const inBasis: Record<RecordBasis, (row: number) => boolean> = {
    records: () => true,
    "observation-records": (row) => evids[row] === 0,
    "dose-records": (row) => evids[row] === 1,
    "blq-records": (row) => isObserved(row) && blqs[row] === 1,
  };
  const hasValue = (values: readonly (number | null)[], row: number) =>
    values[row] !== null && values[row] !== undefined;

  const rowsOf = new Map<number | null, number[]>();
  for (const row of rows) {
    const id = ids[row] ?? null;
    const subjectRows = rowsOf.get(id) ?? [];
    subjectRows.push(row);
    rowsOf.set(id, subjectRows);
  }
  const subjects = [...rowsOf.values()];
  const perSubject = (counted: (row: number) => boolean): CountRange =>
    countRange(subjects.map((subjectRows) => subjectRows.filter(counted).length));

  const columns = dataset.columns.map(({ name, unit }): ColumnSelection => {
    const values = column(name);
    const symbol = unit === null ? null : unit.symbol;
    const standard = standardDescription(name);
    if (standard === undefined) {
      // A covariate: one value per subject, its first recorded one.
      const recorded = subjects.map((subjectRows) =>
        subjectRows.filter((row) => hasValue(values, row)).map((row) => values[row] ?? 0),
      );
      const firsts = recorded.flatMap((subjectValues) => subjectValues.slice(0, 1));
      return {
        name,
        unit: symbol,
        basis: "subjects",
        total: subjects.length,
        missing: subjects.length - firsts.length,
        values: firsts,
        timeVarying: recorded.some((subjectValues) => new Set(subjectValues).size > 1),
      };
    }
    const selected = rows.filter(inBasis[standard.basis]);
    const present = selected.filter((row) => hasValue(values, row));
    // Concentrations: observed records above the limit of quantification only.
    const toSummarise =
      name === "DV" ? present.filter((row) => isObserved(row) && blqs[row] !== 1) : present;
    return {
      name,
      unit: symbol,
      basis: standard.basis,
      total: selected.length,
      missing: selected.length - present.length,
      values: standard.statistics ? toSummarise.map((row) => values[row] ?? 0) : null,
      timeVarying: null,
    };
  });

  return {
    records: rows.length,
    ...summarizeDataset(dataset),
    perSubject: {
      observations: perSubject(isObserved),
      doses: perSubject(inBasis["dose-records"]),
    },
    columns,
  };
}
