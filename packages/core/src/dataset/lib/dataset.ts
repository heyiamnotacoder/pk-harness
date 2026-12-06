import {
  BASE_DIMENSIONS,
  describeUnits,
  parseUnit,
  UnitError,
  type BaseDimension,
  type Unit,
} from "../../units/index.ts";
import { BLQ_FLAG_HELP, readBlqFlag, readBlqMarker, type BlqOptions } from "./blq.ts";
import { DatasetError } from "./errors.ts";
import { rowList } from "./plan.ts";
import type { Table } from "./table.ts";

/** Where a Dataset's records came from (D30). */
export const DATASET_ORIGINS = ["patient-derived", "public", "simulated"] as const;
export type DatasetOrigin = (typeof DATASET_ORIGINS)[number];

/**
 * The standard NONMEM-style columns (D35), in their stored order. DUR (an
 * infusion's duration, in TIME's unit, on its dose record) is optional. BLQ
 * (1 for a record below the lower limit of quantification) and LLOQ (that
 * limit, in DV's unit) are present only when the Dataset has BLQ records or a
 * BLQ flag.
 */
export const STANDARD_COLUMNS = [
  "ID",
  "TIME",
  "DV",
  "AMT",
  "EVID",
  "MDV",
  "CMT",
  "DUR",
  "BLQ",
  "LLOQ",
] as const;
export type StandardColumn = (typeof STANDARD_COLUMNS)[number];

/** How a Dataset's doses were given, when the user stated it at import. */
export const DOSE_ROUTES = ["extravascular", "iv-bolus", "iv-infusion"] as const;
export type DoseRoute = (typeof DOSE_ROUTES)[number];

/** Units each standard value column accepts. DUR takes TIME's unit and LLOQ DV's; the others take no unit. */
export const STANDARD_UNITS: Partial<Record<StandardColumn, readonly BaseDimension[]>> = {
  TIME: ["time"],
  DV: ["concentration"],
  AMT: ["mass", "amount"],
};

export interface DatasetColumn {
  readonly name: string;
  /** Null for columns that hold codes or identifiers rather than quantities. */
  readonly unit: Unit | null;
}

/** A Dataset in the standard layout: numeric columns, each value column with a unit. */
export interface Dataset {
  readonly columns: readonly DatasetColumn[];
  /** Column values by column name; null where a value is missing. */
  readonly values: Readonly<Record<string, readonly (number | null)[]>>;
  readonly origin: DatasetOrigin;
  /** How the doses were given, if the user said so at import. */
  readonly route: DoseRoute | null;
  /** SHA-256 fingerprint of the original file the Dataset was imported from (D22). */
  readonly sourceFingerprint: string;
}

/** One dose per subject, for a time–concentration table without dose records. */
export interface SingleDose {
  /** In AMT's unit. */
  readonly amount: number;
  /** In TIME's unit. */
  readonly time: number;
}

export interface BuildDatasetOptions {
  /** Standard column → source column. Standard columns not listed map to a source column of the same name. */
  readonly mapping?: Readonly<Partial<Record<StandardColumn, string>>>;
  /** Units by Dataset column name: required for TIME, DV, AMT and every covariate. */
  readonly units: Readonly<Record<string, string>>;
  readonly origin: DatasetOrigin;
  readonly sourceFingerprint: string;
  /** Complete a table that has no dose records with this dose for every subject. Without an ID column, the table is one subject. */
  readonly dose?: SingleDose;
  /** How the doses were given. */
  readonly route?: DoseRoute;
  /** Markers and the limit for values below the limit of quantification. */
  readonly blq?: BlqOptions;
}

/** Column values by name; a column is absent until it is read or derived. */
type Values = Partial<Record<string, (number | null)[]>>;

function isStandard(name: string): name is StandardColumn {
  return (STANDARD_COLUMNS as readonly string[]).includes(name);
}

/** The Dataset's covariate columns: every column that is not a standard one, in stored order. */
export function covariateColumns(dataset: Dataset): string[] {
  return dataset.columns.map((column) => column.name).filter((name) => !isStandard(name));
}

/** The units of TIME, DV and AMT, which every Dataset has. */
export function datasetUnits(dataset: Dataset): { time: Unit; concentration: Unit; dose: Unit } {
  const unitOf = (name: StandardColumn) => {
    const unit = dataset.columns.find((column) => column.name === name)?.unit;
    if (unit === undefined || unit === null) {
      throw new Error(`The Dataset's ${name} column has no unit.`);
    }
    return unit;
  };
  return { time: unitOf("TIME"), concentration: unitOf("DV"), dose: unitOf("AMT") };
}

/** Dataset column name → index of the source column it comes from. */
function resolveColumns(table: Table, options: BuildDatasetOptions, problems: string[]) {
  const mapping = options.mapping ?? {};
  const sources = new Map<string, number>();
  const mappedSources = new Set<string>();
  for (const standard of STANDARD_COLUMNS) {
    const source = mapping[standard];
    if (source === undefined) continue;
    const index = table.columns.indexOf(source);
    if (index < 0) {
      problems.push(
        `${standard} is mapped to "${source}", which is not a column of the file (columns: ${table.columns.join(", ")}).`,
      );
      continue;
    }
    sources.set(standard, index);
    mappedSources.add(source);
  }
  table.columns.forEach((name, index) => {
    if (mappedSources.has(name)) return;
    if (sources.has(name)) {
      problems.push(
        `The file has a ${name} column, but ${name} is mapped to "${String(mapping[name as StandardColumn])}". Rename or drop one of them.`,
      );
      return;
    }
    sources.set(name, index);
  });
  const required: readonly StandardColumn[] =
    options.dose === undefined ? ["ID", "TIME", "DV", "AMT"] : ["TIME", "DV"];
  for (const standard of required) {
    if (!sources.has(standard)) {
      problems.push(
        `The Dataset needs ${standard === "AMT" ? "an" : "a"} ${standard} column: map one with ${standard}=<source column>.`,
      );
    }
  }
  if (options.dose !== undefined && sources.has("AMT")) {
    problems.push(
      `The file already has dose amounts (column ${table.columns[sources.get("AMT") ?? -1] ?? "AMT"}): give the dose as options only for a table without dose records.`,
    );
  }
  return sources;
}

/** Standard columns in the unit of another column, which is set once that one's unit is known. */
const UNIT_OF: Partial<Record<StandardColumn, StandardColumn>> = { DUR: "TIME", LLOQ: "DV" };

function resolveUnit(name: string, given: string | undefined, problems: string[]): Unit | null {
  const sameAs = isStandard(name) ? UNIT_OF[name] : undefined;
  if (sameAs !== undefined) {
    if (given !== undefined) {
      problems.push(`Column ${name} takes ${sameAs}'s unit; give that one instead.`);
    }
    return null;
  }
  const standard = isStandard(name);
  const expected = standard ? STANDARD_UNITS[name] : undefined;
  if (standard && expected === undefined) {
    if (given !== undefined) problems.push(`Column ${name} takes no unit.`);
    return null;
  }
  if (given === undefined) {
    problems.push(`Column ${name} needs a unit (${describeUnits(expected ?? BASE_DIMENSIONS)}).`);
    return null;
  }
  try {
    return parseUnit(given, expected === undefined ? {} : { expect: expected });
  } catch (error) {
    if (error instanceof UnitError) {
      problems.push(`Column ${name}: ${error.message}`);
      return null;
    }
    throw error;
  }
}

function parseNumber(text: string | undefined): number | null | undefined {
  const trimmed = (text ?? "").trim();
  if (trimmed === "" || trimmed === ".") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

/** Name a Dataset column for people, with the file's column it came from when that differs. */
type Label = (name: string) => string;

/** Rows a column could not read, as one problem. Never quotes the cells, which may hold Identifiers. */
function unreadable(column: string, rows: readonly number[], what: [string, string]): string {
  return `Column ${column}: ${rowList(rows)} ${rows.length === 1 ? `is ${what[0]}` : `are ${what[1]}`}.`;
}

/**
 * Read every source column into numbers. DV cells may be BLQ markers and the
 * BLQ column holds flags; both become the BLQ and LLOQ columns.
 */
function readValues(
  table: Table,
  sources: ReadonlyMap<string, number>,
  options: BuildDatasetOptions,
  label: Label,
  problems: string[],
): { values: Values; blqFound: boolean } {
  const values: Values = {};
  const cell = (row: readonly string[], index: number) => (row[index] ?? "").trim();
  const markerLloq = new Map<number, number | null>();
  for (const [name, index] of sources) {
    const bad: number[] = [];
    if (name === "BLQ") {
      values.BLQ = table.rows.map((row, rowIndex) => {
        const flag = readBlqFlag(cell(row, index));
        if (flag === undefined) bad.push(rowIndex);
        return flag ?? null;
      });
      if (bad.length > 0) {
        problems.push(
          unreadable(label(name), bad, [
            `not a BLQ flag (${BLQ_FLAG_HELP})`,
            `not BLQ flags (${BLQ_FLAG_HELP})`,
          ]),
        );
      }
      continue;
    }
    values[name] = table.rows.map((row, rowIndex) => {
      const text = cell(row, index);
      const value = parseNumber(text);
      if (value !== undefined) return value;
      const marker = name === "DV" ? readBlqMarker(text, options.blq ?? {}) : undefined;
      if (marker !== undefined) {
        markerLloq.set(rowIndex, marker.lloq);
        return null;
      }
      bad.push(rowIndex);
      return null;
    });
    if (bad.length > 0)
      problems.push(unreadable(label(name), bad, ["not a number", "not numbers"]));
  }
  const blqFound = sources.has("BLQ") || markerLloq.size > 0;
  if (blqFound) applyBlq(values, markerLloq, table.rows.length, options.blq?.lloq ?? null);
  return { values, blqFound };
}

/**
 * Turn BLQ markers and flags into the stored convention: DV 0, BLQ 1, and
 * LLOQ the limit where it is known (given in an LLOQ column, stated in a
 * marker such as "<0.5", or given as an option). What a flagged record's DV
 * holds varies between files (the limit, half of it, or the raw reading), so
 * it is never taken as the limit.
 */
function applyBlq(
  values: Values,
  markerLloq: ReadonlyMap<number, number | null>,
  rowCount: number,
  optionLloq: number | null,
): void {
  const flags = values.BLQ;
  const dv = (values.DV ??= Array<number | null>(rowCount).fill(null));
  const lloq = (values.LLOQ ??= Array<number | null>(rowCount).fill(null));
  values.BLQ = Array.from({ length: rowCount }, (_, row) => {
    const below = markerLloq.has(row) || flags?.[row] === 1;
    if (!below) return 0;
    lloq[row] = lloq[row] ?? markerLloq.get(row) ?? optionLloq;
    dv[row] = 0;
    return 1;
  });
}

/** Derive EVID from AMT (a positive amount is a dose) and MDV from EVID and DV, when not given. */
function deriveEventColumns(values: Values, units: Map<string, Unit | null>): void {
  const amounts = values.AMT;
  if (amounts !== undefined && values.EVID === undefined) {
    values.EVID = amounts.map((amount) => (amount !== null && amount > 0 ? 1 : 0));
    units.set("EVID", null);
  }
  const evids = values.EVID;
  const observed = values.DV;
  if (evids !== undefined && observed !== undefined && values.MDV === undefined) {
    values.MDV = evids.map((evid, row) => (evid !== 0 || observed[row] === null ? 1 : 0));
    units.set("MDV", null);
  }
}

/**
 * Every record has an ID and a TIME, TIME never decreases within a subject,
 * and every subject has a dose. Problems name the column and rows only.
 */
function checkConsistency(
  values: Values,
  rowCount: number,
  dosedByOption: boolean,
  label: Label,
  problems: string[],
): void {
  const ids = values.ID ?? [];
  const times = values.TIME ?? [];
  const evids = values.EVID ?? [];
  const latest = new Map<number, { time: number; row: number }>();
  const firstRow = new Map<number, number>();
  const dosed = new Set<number>();
  const noId: number[] = [];
  const noTime: number[] = [];
  const backwards: string[] = [];
  for (let row = 0; row < rowCount; row++) {
    const id = ids[row] ?? null;
    const time = times[row] ?? null;
    if (id === null) {
      noId.push(row);
      continue;
    }
    if (!firstRow.has(id)) firstRow.set(id, row);
    if (evids[row] === 1) dosed.add(id);
    if (time === null) {
      noTime.push(row);
      continue;
    }
    const previous = latest.get(id);
    if (previous !== undefined && time < previous.time) {
      backwards.push(
        `Column ${label("TIME")}: row ${String(row + 1)} is earlier than row ${String(previous.row + 1)} of the same subject; times must not decrease within a subject.`,
      );
      continue;
    }
    latest.set(id, { time, row });
  }
  if (noId.length > 0) {
    problems.push(
      `Column ${label("ID")}: ${rowList(noId)} ${noId.length === 1 ? "is" : "are"} empty; every record needs a subject.`,
    );
  }
  if (noTime.length > 0) {
    problems.push(
      `Column ${label("TIME")}: ${rowList(noTime)} ${noTime.length === 1 ? "is" : "are"} empty; every record needs a time.`,
    );
  }
  problems.push(...backwards);
  const negative = (values.DUR ?? []).flatMap((duration, row) =>
    duration !== null && duration < 0 ? [row] : [],
  );
  if (negative.length > 0) {
    problems.push(
      `Column ${label("DUR")}: ${rowList(negative)} ${negative.length === 1 ? "is" : "are"} negative; an infusion's duration is 0 or more.`,
    );
  }
  if (dosedByOption) return;
  for (const [id, row] of firstRow) {
    if (!dosed.has(id)) {
      problems.push(
        `Column ${label("AMT")}: the subject first seen at row ${String(row + 1)} has no dose record (no row with an amount above 0).`,
      );
    }
  }
}

/**
 * Add one dose record per subject at the dose time: before the subject's
 * first record after it, so pre-dose samples, including one taken at the dose
 * time, stay first. Covariates are copied from the subject's first record;
 * CMT is left missing, since the dosing compartment is not known.
 */
function addDoses(values: Values, rowCount: number, dose: SingleDose): Values {
  const ids = values.ID ?? [];
  const times = values.TIME ?? [];
  const names = Object.keys(values);
  const lastRow = new Map<number | null, number>();
  const firstRow = new Map<number | null, number>();
  for (let row = 0; row < rowCount; row++) {
    const id = ids[row] ?? null;
    if (!firstRow.has(id)) firstRow.set(id, row);
    lastRow.set(id, row);
  }
  const placed = new Set<number | null>();
  const result: Values = Object.fromEntries(names.map((name) => [name, []]));
  const pushDose = (id: number | null) => {
    const template = firstRow.get(id) ?? 0;
    for (const name of names) {
      const column = result[name] ?? [];
      const record: Partial<Record<string, number | null>> = {
        ID: id,
        TIME: dose.time,
        DV: null,
        AMT: dose.amount,
        EVID: 1,
        MDV: 1,
        CMT: null,
        DUR: null,
        BLQ: 0,
        LLOQ: null,
      };
      column.push(name in record ? (record[name] ?? null) : (values[name]?.[template] ?? null));
    }
    placed.add(id);
  };
  for (let row = 0; row < rowCount; row++) {
    const id = ids[row] ?? null;
    if (!placed.has(id) && (times[row] ?? -Infinity) > dose.time) pushDose(id);
    for (const name of names) result[name]?.push(values[name]?.[row] ?? null);
    if (!placed.has(id) && lastRow.get(id) === row) pushDose(id);
  }
  return result;
}

/**
 * Build a Dataset in the standard layout from a table read from the user's
 * file. Collects every problem it finds and throws them together in one
 * DatasetError, in reading order: columns and units first, then values, then
 * consistency across records. No problem quotes a value from the file.
 */
export function buildDataset(table: Table, options: BuildDatasetOptions): Dataset {
  const structural: string[] = [];
  const sources = resolveColumns(table, options, structural);
  const label: Label = (name) => {
    const index = sources.get(name);
    const file = index === undefined ? name : (table.columns[index] ?? name);
    return file === name ? name : `${name} (file column ${file})`;
  };

  const units = new Map<string, Unit | null>();
  if (options.dose !== undefined && !sources.has("ID")) units.set("ID", null);
  for (const name of sources.keys()) {
    units.set(name, resolveUnit(name, options.units[name], structural));
  }
  if (options.dose !== undefined && !sources.has("AMT")) {
    units.set("AMT", resolveUnit("AMT", options.units.AMT, structural));
  }
  for (const name of Object.keys(options.units)) {
    if (!units.has(name)) {
      structural.push(`A unit was given for ${name}, which is not a column of the Dataset.`);
    }
  }

  const valueProblems: string[] = [];
  const { values: read, blqFound } = readValues(table, sources, options, label, valueProblems);
  let values = read;
  const rowCount = table.rows.length;
  if (blqFound) units.set("BLQ", null);
  if (blqFound) units.set("LLOQ", null);
  for (const [name, sameAs] of Object.entries(UNIT_OF)) {
    if (units.has(name)) units.set(name, units.get(sameAs) ?? null);
  }
  if (options.dose !== undefined) {
    values.ID ??= Array<number | null>(rowCount).fill(1);
    values.AMT = Array<number | null>(rowCount).fill(0);
  }
  deriveEventColumns(values, units);

  const problems = [...structural, ...valueProblems];
  if (structural.length === 0) {
    checkConsistency(values, rowCount, options.dose !== undefined, label, problems);
  }
  if (problems.length > 0) throw new DatasetError(problems);
  if (options.dose !== undefined) values = addDoses(values, rowCount, options.dose);

  const names = [
    ...STANDARD_COLUMNS.filter((name) => units.has(name)),
    ...[...units.keys()].filter((name) => !isStandard(name)),
  ];
  return {
    columns: names.map((name) => ({ name, unit: units.get(name) ?? null })),
    values: Object.fromEntries(names.map((name) => [name, values[name] ?? []])),
    origin: options.origin,
    route: options.route ?? null,
    sourceFingerprint: options.sourceFingerprint,
  };
}

export interface DatasetSummary {
  readonly subjects: number;
  readonly doses: number;
  /** Observation records, including those below the limit of quantification. */
  readonly observations: number;
  /** Observation records below the lower limit of quantification. */
  readonly blq: number;
}

/** Counts of subjects, dose records, observation records and BLQ records. */
export function summarizeDataset(dataset: Dataset): DatasetSummary {
  const ids = dataset.values.ID ?? [];
  const evids = dataset.values.EVID ?? [];
  const mdvs = dataset.values.MDV ?? [];
  const blqs = dataset.values.BLQ ?? [];
  return {
    subjects: new Set(ids).size,
    doses: evids.filter((evid) => evid === 1).length,
    observations: evids.filter((evid, row) => evid === 0 && mdvs[row] === 0).length,
    blq: blqs.filter((blq, row) => blq === 1 && evids[row] === 0 && mdvs[row] === 0).length,
  };
}
