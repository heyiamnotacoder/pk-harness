/**
 * The columns of an original file as the pre-import Profile describes them
 * (D35 as amended for M2-11): what each column looks like, before any mapping.
 * D36's Identifier detection runs first, so a column that may hold Identifiers
 * (names, hospital numbers, dates, subject IDs) is described by name and kind
 * only, and only the other number columns get values to summarise.
 */
import { readClock } from "./calendar.ts";
import { readBlqMarker } from "./blq.ts";
import { isPlainNumber } from "./identifiers.ts";
import { classify, isMissing, readDates } from "./plan.ts";
import type { StandardColumn } from "./dataset.ts";
import { headerUnit, standardColumnNamed } from "./suggest.ts";
import type { Table } from "./table.ts";

/**
 * What a column's values look like: all numbers (BLQ markers aside), calendar
 * dates (with or without a time of day), clock times, anything else, or
 * nothing at all.
 */
export const COLUMN_KINDS = ["number", "date", "clock-time", "text", "empty"] as const;
export type ColumnKind = (typeof COLUMN_KINDS)[number];

/** One column of an original file, without any of its values but the numbers to summarise. */
export interface ColumnDescription {
  readonly name: string;
  readonly kind: ColumnKind;
  /** The unit written in the header, such as "ng/mL" in "Conc (ng/mL)", if any. */
  readonly unit: string | null;
  /** Cells left empty or written ".". */
  readonly missing: number;
  /** Cells of a number column written as below the limit of quantification, such as BLQ or <0.5. */
  readonly blq: number;
  /** Why the column is treated as holding Identifiers (D36), for people; null when it is not. Never quotes a value. */
  readonly identifier: string | null;
  /** The numbers to summarise, BLQ markers left out: only for number columns that are not Identifiers. */
  readonly values: readonly number[] | null;
}

function kindOf(present: readonly string[], blq: number): ColumnKind {
  if (present.length === 0) return blq > 0 ? "number" : "empty";
  if (present.every(isPlainNumber)) return "number";
  if (readDates(present).unread.length === 0) return "date";
  if (present.every((value) => readClock(value) !== undefined)) return "clock-time";
  return "text";
}

/** Whole numbers this long are more often hospital numbers or encoded dates than measurements. */
const LONG_WHOLE_NUMBER = /^\d{5,}$/;
/** Standard columns whose large whole numbers are measurements: concentrations and amounts. */
const MEASURED: readonly (StandardColumn | null)[] = ["DV", "AMT", "LLOQ"];

/**
 * Before mapping, a number column's statistics would show its minimum and
 * maximum, so the pre-import Profile is more cautious than import (where the
 * user decides every flagged column): five-digit whole numbers anywhere but
 * in concentrations and amounts, and a covariate of nothing but years.
 */
function numberIdentifier(present: readonly string[], named: StandardColumn | null): string | null {
  if (!MEASURED.includes(named) && present.some((value) => LONG_WHOLE_NUMBER.test(value))) {
    return "it holds whole numbers of five or more digits, such as hospital numbers or encoded dates";
  }
  const isYear = (value: string) =>
    /^\d{4}$/.test(value) && Number(value) >= 1900 && Number(value) <= 2100;
  if (named === null && present.length > 0 && present.every(isYear)) {
    return "it holds four-digit whole numbers that may be years, such as years of birth";
  }
  return null;
}

/** Describe one column, from its header and its values. */
function describeColumn(name: string, cells: readonly string[]): ColumnDescription {
  const markers = cells.map((cell) => !isMissing(cell) && readBlqMarker(cell, {}) !== undefined);
  const withoutMarkers = cells.map((cell, row) => (markers[row] === true ? "" : cell));
  const present = withoutMarkers.filter((cell) => !isMissing(cell));
  const blqCount = markers.filter(Boolean).length;
  const kind = kindOf(present, blqCount);
  // Markers count only in number columns; elsewhere they are text like any other.
  const values = kind === "number" ? withoutMarkers : cells;
  const blq = kind === "number" ? blqCount : 0;
  const named = standardColumnNamed(name);

  // Not yet mapped: a column is judged as the standard column its name
  // suggests (large amounts and concentrations are not taken for phone
  // numbers), and any other as a covariate, with D36's most cautious rules.
  const plan = classify(
    {
      name,
      values,
      isId: false,
      isTime: false,
      isStandard: named !== null && named !== "ID",
    },
    [],
  );
  let identifier: string | null;
  switch (plan.kind) {
    case "drop":
      identifier = plan.detail;
      break;
    case "suspect":
      identifier = plan.reason;
      break;
    case "birth":
      identifier = "its name suggests dates of birth";
      break;
    case "dates":
      identifier = "it holds calendar dates";
      break;
    default:
      identifier = named === "ID" ? "its name suggests subject or patient IDs" : null;
  }
  identifier ??= kind === "number" ? numberIdentifier(present, named) : null;
  return {
    name,
    kind,
    unit: headerUnit(name),
    missing: cells.filter(isMissing).length,
    blq,
    identifier,
    values: kind === "number" && identifier === null ? present.map(Number) : null,
  };
}

/**
 * Describe every column of an original file for its pre-import Profile.
 * Reads the table only; never returns a cell's text.
 */
export function describeColumns(table: Table): ColumnDescription[] {
  return table.columns.map((name, index) =>
    describeColumn(
      name,
      table.rows.map((row) => (row[index] ?? "").trim()),
    ),
  );
}
