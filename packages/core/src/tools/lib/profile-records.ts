// Which records each column of a Dataset Profile describes, and the counts of
// records and subjects. Choosing and counting records is bookkeeping (see
// docs/ARCHITECTURE.md, "Where numbers come from"); every statistic is
// computed from these selections in R.
import { summarizeDataset, type Dataset } from "../../dataset/index.ts";

/**
 * Which records a column's statistics and missing values describe:
 * - `records`: every record;
 * - `observation-records`: records with EVID 0, observed or not; statistics
 *   leave out values below the limit of quantification (stored as 0);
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

/** Columns that hold codes or identifiers: no statistics, only missing values. */
const CODE_COLUMNS: ReadonlySet<string> = new Set(["ID", "EVID", "MDV", "CMT", "BLQ"]);

/** The basis of each standard column; any other column is a covariate, described over subjects. */
const BASIS_OF: Readonly<Partial<Record<string, RecordBasis>>> = {
  ID: "records",
  TIME: "records",
  DV: "observation-records",
  AMT: "dose-records",
  EVID: "records",
  MDV: "records",
  CMT: "records",
  BLQ: "records",
  LLOQ: "blq-records",
};

/** One column, with the values R summarises: null for code columns. */
export interface ColumnSelection {
  readonly name: string;
  readonly unit: string | null;
  readonly basis: ProfileBasis;
  /** How many records (or subjects) the basis holds. */
  readonly records: number;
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
export interface ProfileRecords {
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

/** Choose and count the records each part of the Profile describes. */
export function selectProfileRecords(dataset: Dataset): ProfileRecords {
  const column = (name: string) => dataset.values[name] ?? [];
  const ids = column("ID");
  const evids = column("EVID");
  const mdvs = column("MDV");
  const blqs = column("BLQ");
  const rows = ids.map((_, row) => row);
  const isObservationRecord = (row: number) => evids[row] === 0;
  const isObservation = (row: number) => isObservationRecord(row) && mdvs[row] === 0;
  const isBlq = (row: number) => isObservation(row) && blqs[row] === 1;
  const inBasis: Record<RecordBasis, (row: number) => boolean> = {
    records: () => true,
    "observation-records": isObservationRecord,
    "dose-records": (row) => evids[row] === 1,
    "blq-records": isBlq,
  };

  const subjects = [...new Set(ids)];
  const rowsOf = new Map(subjects.map((id) => [id, rows.filter((row) => ids[row] === id)]));
  const perSubject = (counted: (row: number) => boolean): CountRange => {
    const counts = subjects.map((id) => (rowsOf.get(id) ?? []).filter(counted).length);
    return { min: Math.min(...counts), max: Math.max(...counts) };
  };

  const columns = dataset.columns.map(({ name, unit }): ColumnSelection => {
    const values = column(name);
    const symbol = unit === null ? null : unit.symbol;
    const basis = BASIS_OF[name];
    if (basis === undefined) {
      // A covariate: one value per subject, its first recorded one.
      const recorded = subjects.map((id) =>
        (rowsOf.get(id) ?? []).flatMap((row) => {
          const value = values[row];
          return value === null || value === undefined ? [] : [value];
        }),
      );
      const firsts = recorded.flatMap((subjectValues) => subjectValues.slice(0, 1));
      return {
        name,
        unit: symbol,
        basis: "subjects",
        records: subjects.length,
        missing: subjects.length - firsts.length,
        values: firsts,
        timeVarying: recorded.some((subjectValues) => new Set(subjectValues).size > 1),
      };
    }
    const selected = rows.filter(inBasis[basis]);
    const present = selected.filter((row) => values[row] !== null && values[row] !== undefined);
    const summarised = name === "DV" ? present.filter((row) => blqs[row] !== 1) : present;
    return {
      name,
      unit: symbol,
      basis,
      records: selected.length,
      missing: selected.length - present.length,
      values: CODE_COLUMNS.has(name) ? null : summarised.map((row) => values[row] ?? 0),
      timeVarying: null,
    };
  });

  return {
    records: rows.length,
    ...summarizeDataset(dataset),
    perSubject: {
      observations: perSubject(isObservation),
      doses: perSubject(inBasis["dose-records"]),
    },
    columns,
  };
}
