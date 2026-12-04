import type { DateOrder } from "./calendar.ts";
import {
  AGE,
  convertBirthDate,
  convertOtherDates,
  convertTime,
  type Conversion,
  type Subjects,
} from "./conversions.ts";
import { STANDARD_COLUMNS, type StandardColumn } from "./dataset.ts";
import { DatasetError } from "./errors.ts";
import {
  applyDecisions,
  classify,
  isMissing,
  type ColumnChange,
  type IdentifierDecision,
  type Plan,
  type SuspectedIdentifier,
} from "./plan.ts";
import type { Table } from "./table.ts";

export const DATE_ORDERS = ["dmy", "mdy"] as const satisfies readonly DateOrder[];

export interface DeidentifyOptions {
  /** Standard column → source column, as for buildDataset. */
  readonly mapping?: Readonly<Partial<Record<StandardColumn, string>>>;
  /** Units by Dataset column name. TIME's unit is the unit dates are converted to. */
  readonly units: Readonly<Record<string, string>>;
  /** The user's decision on each suspected Identifier, by source column. "drop" also drops any other column. */
  readonly decisions?: Readonly<Record<string, IdentifierDecision>>;
  /** Day or month first, for dates such as 02/03/2024 that the data cannot settle. */
  readonly dateOrder?: DateOrder;
}

/**
 * The outcome of de-identification. A table is only produced once every
 * suspected Identifier has a decision, so nothing undecided can be written.
 */
export type Deidentification =
  | {
      readonly status: "blocked";
      readonly changes: readonly ColumnChange[];
      readonly suspected: readonly SuspectedIdentifier[];
    }
  | {
      readonly status: "ready";
      readonly changes: readonly ColumnChange[];
      readonly suspected: readonly [];
      /** The de-identified table: same source column names, except date of birth becomes AGE. */
      readonly table: Table;
      /** The units to build the Dataset with: the given ones, plus those of converted columns. */
      readonly units: Readonly<Record<string, string>>;
    };

/** Subjects numbered in order of first appearance, and which rows are doses (EVID 1 or 4, else AMT > 0). */
function findSubjects(
  table: Table,
  plans: readonly Plan[],
  source: (s: StandardColumn) => string,
): Subjects {
  const cell = (row: readonly string[], index: number) => (row[index] ?? "").trim();
  const idIndex = table.columns.indexOf(source("ID"));
  const ofRow =
    plans[idIndex]?.kind === "id"
      ? table.rows.map((row) => (isMissing(cell(row, idIndex)) ? undefined : cell(row, idIndex)))
      : undefined;
  const number = new Map<string, number>();
  for (const subject of ofRow ?? []) {
    if (subject !== undefined && !number.has(subject)) number.set(subject, number.size + 1);
  }
  const evidIndex = table.columns.indexOf(source("EVID"));
  const amtIndex = table.columns.indexOf(source("AMT"));
  const isDose = table.rows.map((row) =>
    evidIndex >= 0
      ? [1, 4].includes(Number(cell(row, evidIndex)))
      : Number(cell(row, amtIndex)) > 0,
  );
  return { ofRow, number, isDose };
}

/** The change and the fate of each column, once every plan is final. */
function settle(work: Conversion) {
  const changes: ColumnChange[] = [];
  const suspected: SuspectedIdentifier[] = [];
  const kept: number[] = [];
  work.plans.forEach((plan, index) => {
    const column = work.table.columns[index] ?? "";
    switch (plan.kind) {
      case "id": {
        const count = work.subjects.number.size;
        changes.push({
          column,
          action: "renumbered",
          detail: `patient IDs replaced by sequential numbers ${count === 1 ? "(1)" : `1–${String(count)}`}; the original IDs are not kept`,
        });
        kept.push(index);
        return;
      }
      case "drop":
        changes.push({ column, action: "dropped", detail: plan.detail });
        return;
      case "suspect":
        suspected.push({ column, reason: plan.reason });
        return;
      case "keep":
        if (plan.change !== undefined) changes.push(plan.change);
        kept.push(index);
        return;
      default: {
        const note = work.notes.get(index);
        if (note !== undefined) changes.push(note);
        if (!work.merged.has(index)) kept.push(index);
      }
    }
  });
  return { changes, suspected, kept };
}

/** The de-identified table and its units: kept columns only, IDs renumbered, conversions applied. */
function assemble(work: Conversion, kept: readonly number[]) {
  const { table, plans, subjects } = work;
  const gone = new Set(
    table.columns.filter((_, index) => !kept.includes(index) || plans[index]?.kind === "birth"),
  );
  const units = Object.fromEntries(
    Object.entries({ ...work.units, ...work.addedUnits }).filter(([name]) => !gone.has(name)),
  );
  const cell = (rowIndex: number, index: number): string => {
    const original = table.rows[rowIndex]?.[index] ?? "";
    if (plans[index]?.kind === "id") {
      const subject = subjects.ofRow?.[rowIndex];
      return subject === undefined ? original : String(subjects.number.get(subject));
    }
    return work.converted.get(index)?.[rowIndex] ?? original;
  };
  return {
    table: {
      columns: kept.map((index) =>
        plans[index]?.kind === "birth" ? AGE : (table.columns[index] ?? ""),
      ),
      rows: table.rows.map((_, rowIndex) => kept.map((index) => cell(rowIndex, index))),
    },
    units,
  };
}

/**
 * De-identify a table read from the user's file, before anything is written
 * (D36). Name and free-text columns are dropped; patient IDs become
 * sequential numbers and the mapping key is never kept; calendar dates and
 * times become time since each subject's first dose; date of birth becomes
 * age at first dose. Any other column that looks like an Identifier blocks
 * the result until the user decides to drop or keep it.
 *
 * Throws DatasetError for problems the user must fix. No message, change or
 * reason ever quotes a value from the file, since any value may be an
 * Identifier.
 */
export function deidentify(table: Table, options: DeidentifyOptions): Deidentification {
  const problems: string[] = [];
  const mapping = options.mapping ?? {};
  const source = (standard: StandardColumn) => mapping[standard] ?? standard;
  const standardSources = new Set(STANDARD_COLUMNS.map(source));

  const plans = table.columns.map((name, index) =>
    classify(
      {
        name,
        values: table.rows.map((row) => (row[index] ?? "").trim()),
        isId: name === source("ID"),
        isTime: name === source("TIME"),
        isStandard: standardSources.has(name),
      },
      problems,
    ),
  );
  applyDecisions(table, plans, options.decisions ?? {}, problems);

  const work: Conversion = {
    table,
    plans,
    subjects: findSubjects(table, plans, source),
    timeIndex: table.columns.indexOf(source("TIME")),
    units: options.units,
    dateOrder: options.dateOrder,
    problems,
    converted: new Map(),
    merged: new Set(),
    notes: new Map(),
    addedUnits: {},
  };
  const firstDoses = convertTime(work);
  convertOtherDates(work, firstDoses);
  convertBirthDate(work, firstDoses);
  if (problems.length > 0) throw new DatasetError(problems);

  const { changes, suspected, kept } = settle(work);
  if (suspected.length > 0) return { status: "blocked", changes, suspected };
  return { status: "ready", changes, suspected: [], ...assemble(work, kept) };
}
