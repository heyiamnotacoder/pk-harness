import { parseUnit, UnitError, type BaseDimension, type Unit } from "../../units/index.ts";
import type { Table } from "./table.ts";

/** Where a Dataset's records came from (D30). */
export const DATASET_ORIGINS = ["patient-derived", "public", "simulated"] as const;
export type DatasetOrigin = (typeof DATASET_ORIGINS)[number];

/** The standard NONMEM-style columns (D35), in their stored order. */
export const STANDARD_COLUMNS = ["ID", "TIME", "DV", "AMT", "EVID", "MDV", "CMT"] as const;
export type StandardColumn = (typeof STANDARD_COLUMNS)[number];

/** Standard columns the Dataset must have, after mapping. */
const REQUIRED: readonly StandardColumn[] = ["ID", "TIME", "DV", "AMT"];

/** Units each standard value column accepts; the others take no unit. */
const STANDARD_UNITS: Partial<Record<StandardColumn, readonly BaseDimension[]>> = {
  TIME: ["time"],
  DV: ["concentration"],
  AMT: ["mass", "amount"],
};

const EXAMPLES: Readonly<Partial<Record<StandardColumn, string>>> = {
  TIME: "a time unit such as h, min, d",
  DV: "a concentration unit such as mg/L, ug/mL, ng/mL, umol/L",
  AMT: "a mass unit such as mg, ug, ng, kg or an amount unit such as mmol, umol, nmol",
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
  /** SHA-256 fingerprint of the original file the Dataset was imported from (D22). */
  readonly sourceFingerprint: string;
}

export interface BuildDatasetOptions {
  /** Standard column → source column. Standard columns not listed map to a source column of the same name. */
  readonly mapping?: Readonly<Partial<Record<StandardColumn, string>>>;
  /** Units by Dataset column name: required for TIME, DV, AMT and every covariate. */
  readonly units: Readonly<Record<string, string>>;
  readonly origin: DatasetOrigin;
  readonly sourceFingerprint: string;
}

export class DatasetError extends Error {
  override readonly name = "DatasetError";
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    const [first = "The Dataset has a problem.", ...rest] = problems;
    // The first line stands alone (it becomes a failed Run's summary); the rest follow.
    super(
      rest.length === 0
        ? first
        : `${first} (and ${String(rest.length)} more)\n  ${rest.join("\n  ")}`,
    );
    this.problems = problems;
  }
}

function isStandard(name: string): name is StandardColumn {
  return (STANDARD_COLUMNS as readonly string[]).includes(name);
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
  for (const standard of REQUIRED) {
    if (!sources.has(standard)) {
      problems.push(
        `The Dataset needs ${standard === "AMT" ? "an" : "a"} ${standard} column: map one with ${standard}=<source column>.`,
      );
    }
  }
  return sources;
}

function resolveUnit(name: string, given: string | undefined, problems: string[]): Unit | null {
  const standard = isStandard(name);
  const expected = standard ? STANDARD_UNITS[name] : undefined;
  if (standard && expected === undefined) {
    if (given !== undefined) problems.push(`Column ${name} takes no unit.`);
    return null;
  }
  if (given === undefined) {
    const hint = standard ? ` (${String(EXAMPLES[name])})` : "";
    problems.push(`Column ${name} needs a unit${hint}.`);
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

/** Derive EVID from AMT (a positive amount is a dose) and MDV from EVID and DV, when not given. */
function deriveEventColumns(
  values: Record<string, (number | null)[]>,
  units: Map<string, Unit | null>,
): void {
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

/** Every record has an ID and TIME, TIME never decreases within a subject, every subject has a dose. */
function checkConsistency(
  values: Record<string, (number | null)[]>,
  rowCount: number,
  problems: string[],
): void {
  const ids = values.ID ?? [];
  const times = values.TIME ?? [];
  const evids = values.EVID ?? [];
  const latestTime = new Map<number, number>();
  const subjects = new Set<number>();
  const dosed = new Set<number>();
  for (let row = 0; row < rowCount; row++) {
    const id = ids[row] ?? null;
    const time = times[row] ?? null;
    if (id === null || time === null) {
      problems.push(`Row ${String(row + 1)} has no ${id === null ? "ID" : "TIME"}.`);
      continue;
    }
    subjects.add(id);
    if (evids[row] === 1) dosed.add(id);
    const latest = latestTime.get(id);
    if (latest !== undefined && time < latest) {
      problems.push(
        `Subject ${String(id)}: TIME goes backwards at row ${String(row + 1)} (${String(time)} after ${String(latest)}).`,
      );
      continue;
    }
    latestTime.set(id, time);
  }
  for (const id of subjects) {
    if (!dosed.has(id)) problems.push(`Subject ${String(id)} has no dose record.`);
  }
}

/**
 * Build a Dataset in the standard layout from a table read from the user's
 * file. Collects every problem it finds and throws them together in one
 * DatasetError, in reading order: columns and units first, then values, then
 * consistency across records.
 */
export function buildDataset(table: Table, options: BuildDatasetOptions): Dataset {
  const structural: string[] = [];
  const sources = resolveColumns(table, options, structural);

  const units = new Map<string, Unit | null>();
  for (const name of sources.keys()) {
    units.set(name, resolveUnit(name, options.units[name], structural));
  }
  for (const name of Object.keys(options.units)) {
    if (!sources.has(name)) {
      structural.push(`A unit was given for ${name}, which is not a column of the Dataset.`);
    }
  }

  const valueProblems: string[] = [];
  const values: Record<string, (number | null)[]> = {};
  for (const [name, index] of sources) {
    values[name] = table.rows.map((row, rowIndex) => {
      const value = parseNumber(row[index]);
      if (value !== undefined) return value;
      valueProblems.push(
        `Row ${String(rowIndex + 1)}, column ${name}: "${String(row[index])}" is not a number.`,
      );
      return null;
    });
  }
  deriveEventColumns(values, units);

  const problems = [...structural, ...valueProblems];
  if (structural.length === 0) checkConsistency(values, table.rows.length, problems);
  if (problems.length > 0) throw new DatasetError(problems);

  const names = [
    ...STANDARD_COLUMNS.filter((name) => units.has(name)),
    ...[...units.keys()].filter((name) => !isStandard(name)),
  ];
  return {
    columns: names.map((name) => ({ name, unit: units.get(name) ?? null })),
    values: Object.fromEntries(names.map((name) => [name, values[name] ?? []])),
    origin: options.origin,
    sourceFingerprint: options.sourceFingerprint,
  };
}

export interface DatasetSummary {
  readonly subjects: number;
  readonly doses: number;
  readonly observations: number;
}

/** Counts of subjects, dose records and observation records. */
export function summarizeDataset(dataset: Dataset): DatasetSummary {
  const ids = dataset.values.ID ?? [];
  const evids = dataset.values.EVID ?? [];
  const mdvs = dataset.values.MDV ?? [];
  return {
    subjects: new Set(ids).size,
    doses: evids.filter((evid) => evid === 1).length,
    observations: evids.filter((evid, row) => evid === 0 && mdvs[row] === 0).length,
  };
}
