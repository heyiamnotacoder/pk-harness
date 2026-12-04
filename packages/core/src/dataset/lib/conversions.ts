/**
 * The second step of de-identification: calendar dates and times become time
 * since each subject's first dose, and date of birth becomes age at the first
 * dose. Each step reads the column plans and records its results in a shared
 * Conversion; problems never quote a value from the file.
 */
import { parseUnit, UnitError } from "../../units/index.ts";
import {
  completedYears,
  impliedOrder,
  needsOrder,
  toInstant,
  type DateOrder,
  type WrittenDate,
} from "./calendar.ts";
import { readDates, rowList, type ColumnChange, type Plan } from "./plan.ts";
import type { Table } from "./table.ts";

/** The column date of birth becomes, and its unit. */
export const AGE = "AGE";
const AGE_UNIT = "y";

/** Seconds per time unit, by canonical symbol, for turning calendar intervals into TIME's unit. */
const SECONDS: Readonly<Record<string, number>> = {
  s: 1,
  min: 60,
  h: 3600,
  d: 86_400,
  wk: 604_800,
  y: 31_557_600, // Julian year, 365.25 days
};

/** Subjects of the file: each row's subject key, the sequential number each subject gets, and dose rows. */
export interface Subjects {
  /** Undefined when the file has no ID column (buildDataset reports that). */
  readonly ofRow: readonly (string | undefined)[] | undefined;
  readonly number: ReadonlyMap<string, number>;
  readonly isDose: readonly boolean[];
}

/** What the conversion steps share: their inputs, and the results they record. */
export interface Conversion {
  readonly table: Table;
  /** Column plans; the steps may turn a plan into a drop. */
  readonly plans: Plan[];
  readonly subjects: Subjects;
  /** Index of the TIME source column, or -1. */
  readonly timeIndex: number;
  /** Units as the user gave them, by Dataset column name. */
  readonly units: Readonly<Record<string, string>>;
  readonly dateOrder: DateOrder | undefined;
  readonly problems: string[];
  /** New cell values, by column index. */
  readonly converted: Map<number, string[]>;
  /** Columns folded into TIME, which leave the table. */
  readonly merged: Set<number>;
  /** What each converted column became, for the preview and the Run. */
  readonly notes: Map<number, ColumnChange>;
  /** Units of columns the conversion creates or changes. */
  readonly addedUnits: Record<string, string>;
}

function needsIdColumn(column: string): string {
  return `Column ${column} holds calendar dates: times since the first dose need an ID column.`;
}

function name(work: Conversion, index: number): string {
  return work.table.columns[index] ?? "";
}

function columnsOf(work: Conversion, kind: Plan["kind"]): number[] {
  return work.plans.flatMap((plan, index) => (plan.kind === kind ? [index] : []));
}

function dateOnly(work: Conversion, index: number): boolean {
  const plan = work.plans[index];
  return plan?.kind === "dates" && plan.dates.every((date) => date?.clock == null);
}

/** TIME's unit, for converting calendar intervals; undefined after recording why there is none. */
function timeUnit(work: Conversion, column: string): { symbol: string; ms: number } | undefined {
  const given = work.units.TIME;
  try {
    const symbol = given === undefined ? undefined : parseUnit(given, { expect: ["time"] }).symbol;
    const seconds = symbol === undefined ? undefined : SECONDS[symbol];
    if (symbol !== undefined && seconds !== undefined) return { symbol, ms: seconds * 1000 };
  } catch (error) {
    if (!(error instanceof UnitError)) throw error;
  }
  work.problems.push(
    `Column ${column} holds calendar dates: give TIME a time unit (such as h) to turn them into times since the first dose.`,
  );
  return undefined;
}

/** A column de-identification computes may be given its own unit only if it is the one computed. */
function checkGivenUnit(work: Conversion, column: string, expected: string): void {
  const given = work.units[column];
  if (given === undefined) return;
  let symbol: string | undefined;
  try {
    symbol = parseUnit(given).symbol;
  } catch (error) {
    if (!(error instanceof UnitError)) throw error;
  }
  if (symbol !== expected) {
    work.problems.push(
      `Column ${column} is computed during de-identification, in ${expected}; give it no unit or ${expected}.`,
    );
  }
}

/** The date order of one column's dates, or undefined after recording why it cannot be known. */
function orderOf(
  work: Conversion,
  column: string,
  dates: readonly (WrittenDate | undefined)[],
): DateOrder | null | undefined {
  const given = work.dateOrder;
  const written = dates.filter((date) => date !== undefined);
  const implied = impliedOrder(written);
  if (implied === "conflict") {
    work.problems.push(
      `Column ${column}: some dates are only valid day first and others only month first.`,
    );
    return undefined;
  }
  if (implied !== null) {
    if (given !== undefined && given !== implied) {
      work.problems.push(
        `Column ${column}: the dates are written ${implied === "dmy" ? "day" : "month"} first, but the date order given is ${given}.`,
      );
      return undefined;
    }
    return implied;
  }
  if (!needsOrder(written)) return null;
  if (given === undefined) {
    work.problems.push(
      `Column ${column}: the dates could be day/month or month/day. Say which with the date order (dmy or mdy).`,
    );
    return undefined;
  }
  return given;
}

/**
 * Instants of one date column, optionally with the times of day from a clock
 * column. Undefined after recording a problem.
 */
function instantsOf(
  work: Conversion,
  column: string,
  dates: readonly (WrittenDate | undefined)[],
  clocks?: readonly (number | undefined)[],
): (number | undefined)[] | undefined {
  const order = orderOf(work, column, dates);
  if (order === undefined) return undefined;
  const invalid: number[] = [];
  const instants = dates.map((date, row) => {
    if (date === undefined) return undefined;
    const instant = toInstant(date, order, clocks?.[row]);
    if (instant === undefined) invalid.push(row);
    return instant;
  });
  if (invalid.length > 0) {
    work.problems.push(
      `Column ${column}: ${rowList(invalid)} ${invalid.length === 1 ? "is not a real calendar date" : "are not real calendar dates"}.`,
    );
    return undefined;
  }
  return instants;
}

/** The first dose instant of each subject, from the dose rows of one set of instants. */
function firstDoses(
  subjects: Subjects,
  instants: readonly (number | undefined)[],
): Map<string, number> {
  const first = new Map<string, number>();
  instants.forEach((instant, row) => {
    const subject = subjects.ofRow?.[row];
    if (instant === undefined || subject === undefined || subjects.isDose[row] !== true) return;
    const earlier = first.get(subject);
    if (earlier === undefined || instant < earlier) first.set(subject, instant);
  });
  return first;
}

/** Times since each subject's first dose, in TIME's unit; undefined after recording a problem. */
function sinceFirstDose(
  work: Conversion,
  column: string,
  instants: readonly (number | undefined)[],
  anchors: ReadonlyMap<string, number>,
  unitMs: number,
): string[] | undefined {
  const { subjects } = work;
  const undated = [...subjects.number].filter(([subject]) => !anchors.has(subject));
  if (undated.length > 0) {
    const numbers = undated.map(([, number]) => String(number)).join(", ");
    work.problems.push(
      `Column ${column}: subject${undated.length === 1 ? "" : "s"} ${numbers} ${undated.length === 1 ? "has" : "have"} no dose record with a date, so times since the first dose cannot be worked out.`,
    );
    return undefined;
  }
  return instants.map((instant, row) => {
    const anchor = anchors.get(subjects.ofRow?.[row] ?? "");
    return instant === undefined || anchor === undefined ? "" : String((instant - anchor) / unitMs);
  });
}

/**
 * TIME holding calendar dates and times, perhaps split over a date column and
 * a clock column, becomes time since each subject's first dose. Returns each
 * subject's first-dose instant, or undefined when TIME is not calendar-based
 * or could not be converted.
 */
export function convertTime(work: Conversion): Map<string, number> | undefined {
  const { timeIndex } = work;
  const plan = work.plans[timeIndex];
  if (plan?.kind !== "dates" && plan?.kind !== "clock") return undefined;
  const time = name(work, timeIndex);
  const unit = timeUnit(work, time);
  const fromClock = plan.kind === "clock";
  const partners = fromClock
    ? columnsOf(work, "dates").filter((index) => dateOnly(work, index))
    : dateOnly(work, timeIndex)
      ? columnsOf(work, "clock")
      : [];
  const partner = partners[0];
  if (partners.length > 1) {
    work.problems.push(
      `Column ${time} holds ${fromClock ? "clock times" : "dates"} only, and more than one column could complete it (${partners.map((index) => name(work, index)).join(", ")}): drop the ones that are not sampling ${fromClock ? "dates" : "times"}.`,
    );
    return undefined;
  }
  if (fromClock && partner === undefined) {
    work.problems.push(
      `Column ${time} holds clock times without dates, so times since the first dose cannot be worked out. Include the sampling dates.`,
    );
    return undefined;
  }
  if (plan.kind === "dates" && partner === undefined && !dateOnly(work, timeIndex)) {
    const dayOnly = plan.dates.flatMap((date, row) =>
      date !== undefined && date.clock === null ? [row] : [],
    );
    if (dayOnly.length > 0) {
      work.problems.push(
        `Column ${time}: ${rowList(dayOnly)} ${dayOnly.length === 1 ? "has" : "have"} a date but no time of day, unlike the rest of the column.`,
      );
      return undefined;
    }
  }
  if (work.subjects.ofRow === undefined) {
    work.problems.push(needsIdColumn(time));
    return undefined;
  }
  if (unit === undefined) return undefined;

  const partnerPlan = partner === undefined ? undefined : work.plans[partner];
  const instants = fromClock
    ? instantsOf(
        work,
        name(work, partner ?? timeIndex),
        partnerPlan?.kind === "dates" ? partnerPlan.dates : [],
        plan.clocks,
      )
    : instantsOf(
        work,
        time,
        plan.dates,
        partnerPlan?.kind === "clock" ? partnerPlan.clocks : undefined,
      );
  const anchors = instants === undefined ? undefined : firstDoses(work.subjects, instants);
  const times =
    instants === undefined || anchors === undefined
      ? undefined
      : sinceFirstDose(work, time, instants, anchors, unit.ms);
  if (times !== undefined) work.converted.set(timeIndex, times);

  const what =
    partner === undefined
      ? dateOnly(work, timeIndex)
        ? "calendar dates (from midnight, as no times are given)"
        : "calendar dates and times"
      : fromClock
        ? `clock times, with the dates in ${name(work, partner)},`
        : `calendar dates, with the clock times in ${name(work, partner)},`;
  work.notes.set(timeIndex, {
    column: time,
    action: "converted",
    detail: `${what} → ${unit.symbol} since each subject's first dose`,
  });
  if (partner !== undefined) {
    work.merged.add(partner);
    work.notes.set(partner, {
      column: name(work, partner),
      action: "converted",
      detail: `${fromClock ? "calendar dates" : "clock times"} combined with ${time} into time since each subject's first dose`,
    });
  }
  return anchors;
}

/**
 * Every other date column becomes time since each subject's first dose, in
 * TIME's unit: the first dose from TIME when TIME holds calendar dates,
 * otherwise the subject's first dose row in the column itself. Clock times
 * that no date completes cannot be converted and are dropped.
 */
export function convertOtherDates(
  work: Conversion,
  anchors: ReadonlyMap<string, number> | undefined,
): void {
  for (const index of columnsOf(work, "dates")) {
    const plan = work.plans[index];
    const column = name(work, index);
    if (index === work.timeIndex || work.merged.has(index) || plan?.kind !== "dates") continue;
    const unit = timeUnit(work, column);
    if (unit === undefined) continue;
    if (work.subjects.ofRow === undefined) {
      work.problems.push(needsIdColumn(column));
      continue;
    }
    checkGivenUnit(work, column, unit.symbol);
    const instants = instantsOf(work, column, plan.dates);
    if (instants === undefined) continue;
    const times = sinceFirstDose(
      work,
      column,
      instants,
      anchors ?? firstDoses(work.subjects, instants),
      unit.ms,
    );
    if (times === undefined) continue;
    work.converted.set(index, times);
    work.addedUnits[column] = unit.symbol;
    work.notes.set(index, {
      column,
      action: "converted",
      detail: `calendar dates${dateOnly(work, index) ? "" : " and times"} → ${unit.symbol} since each subject's first dose`,
    });
  }
  for (const index of columnsOf(work, "clock")) {
    if (index !== work.timeIndex && !work.merged.has(index)) {
      work.plans[index] = { kind: "drop", detail: "holds clock times without dates" };
    }
  }
}

/** Each subject's date of birth, recording a problem for any subject with two. */
function birthsBySubject(
  work: Conversion,
  instants: readonly (number | undefined)[],
): Map<string, number> {
  const births = new Map<string, number>();
  const conflicting = new Set<number>();
  instants.forEach((birth, row) => {
    const subject = work.subjects.ofRow?.[row];
    if (birth === undefined || subject === undefined) return;
    const known = births.get(subject);
    if (known !== undefined && known !== birth) {
      conflicting.add(work.subjects.number.get(subject) ?? 0);
    }
    births.set(subject, birth);
  });
  for (const subject of conflicting) {
    work.problems.push(`Subject ${String(subject)} has more than one date of birth.`);
  }
  return births;
}

/** Date of birth becomes AGE: completed years at each subject's first dose (from TIME). */
export function convertBirthDate(
  work: Conversion,
  anchors: ReadonlyMap<string, number> | undefined,
): void {
  const births = columnsOf(work, "birth");
  if (births.length > 1) {
    work.problems.push(
      `More than one column holds dates of birth (${births.map((index) => name(work, index)).join(", ")}): drop all but one.`,
    );
    return;
  }
  const index = births[0];
  if (index === undefined) return;
  const column = name(work, index);
  const { dates, unread } = readDates(work.table.rows.map((row) => (row[index] ?? "").trim()));
  if (work.table.columns.some((other, i) => other === AGE && work.plans[i]?.kind !== "drop")) {
    work.problems.push(`The file already has an ${AGE} column: drop it or the date of birth.`);
    return;
  }
  if (unread.length > 0) {
    work.problems.push(
      `Column ${column}: ${rowList(unread)} ${unread.length === 1 ? "is not a date" : "are not dates"}.`,
    );
    return;
  }
  if (anchors === undefined) {
    work.problems.push(
      `Column ${column}: a date of birth becomes an age only when TIME holds calendar dates. Drop the column, or give the age in a column of its own.`,
    );
    return;
  }
  checkGivenUnit(work, AGE, AGE_UNIT);
  const instants = instantsOf(work, column, dates);
  if (instants === undefined) return;
  const ages = new Map<string, number>();
  for (const [subject, birth] of birthsBySubject(work, instants)) {
    const firstDose = anchors.get(subject);
    if (firstDose === undefined) continue;
    if (birth > firstDose) {
      work.problems.push(
        `Subject ${String(work.subjects.number.get(subject))}: the date of birth is after the first dose.`,
      );
    }
    ages.set(subject, completedYears(birth, firstDose));
  }
  work.converted.set(
    index,
    (work.subjects.ofRow ?? []).map((subject) => {
      const age = subject === undefined ? undefined : ages.get(subject);
      return age === undefined ? "" : String(age);
    }),
  );
  work.addedUnits[AGE] = AGE_UNIT;
  work.notes.set(index, {
    column,
    action: "converted",
    detail: `date of birth → ${AGE}, completed years at each subject's first dose`,
  });
}
