/**
 * Calendar dates and clock times as they appear in hospital spreadsheets, read
 * only so that de-identification can turn them into elapsed times (D36). All
 * arithmetic is in UTC on the written wall-clock values, so daylight saving
 * never shifts an interval.
 */

/** Which comes first in dates such as 02/03/2024: the day or the month. */
export type DateOrder = "dmy" | "mdy";

const CLOCK = String.raw`(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp][Mm]))?`;
const ISO = new RegExp(String.raw`^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ]\s*${CLOCK})?$`);
const NUMERIC = new RegExp(String.raw`^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[T ]\s*${CLOCK})?$`);
const NAMED = new RegExp(
  String.raw`^(\d{1,2})[ -]([A-Za-z]{3,9})[ -,]*(\d{4})(?:[T ]\s*${CLOCK})?$`,
);
const CLOCK_ONLY = new RegExp(String.raw`^${CLOCK}$`);
/** Looser than the parsers: anything a person might have meant as a date. */
const DATE_LIKE = /\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}[ -][A-Za-z]{3,9}[ -,]*\d{2,4}/;

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
] as const;

/** A date as written. When `order` is null the month and day are known; otherwise they need the date order. */
export interface WrittenDate {
  readonly year: number;
  readonly first: number;
  readonly second: number;
  /** "ambiguous" for dates like 02/03/2024; null for ISO and named-month dates (first = month). */
  readonly order: "ambiguous" | null;
  /** Seconds since midnight, or null for a date without a time. */
  readonly clock: number | null;
}

function clockSeconds(
  hours: string | undefined,
  minutes: string | undefined,
  seconds: string | undefined,
  meridiem: string | undefined,
): number | undefined {
  let h = Number(hours);
  const m = Number(minutes);
  const s = seconds === undefined ? 0 : Number(seconds);
  if (meridiem !== undefined) {
    if (h < 1 || h > 12) return undefined;
    h = (h % 12) + (meridiem.toLowerCase() === "pm" ? 12 : 0);
  }
  if (h > 23 || m > 59 || s > 59) return undefined;
  return h * 3600 + m * 60 + s;
}

/** Read a date, with or without a time of day. Undefined if the text is not one. */
export function readDate(text: string): WrittenDate | undefined {
  const trimmed = text.trim();
  let match = ISO.exec(trimmed);
  let date: Omit<WrittenDate, "clock"> | undefined;
  let rest: (string | undefined)[] = [];
  if (match !== null) {
    date = {
      year: Number(match[1]),
      first: Number(match[2]),
      second: Number(match[3]),
      order: null,
    };
    rest = match.slice(4);
  } else if ((match = NUMERIC.exec(trimmed)) !== null) {
    date = {
      year: Number(match[3]),
      first: Number(match[1]),
      second: Number(match[2]),
      order: "ambiguous",
    };
    rest = match.slice(4);
  } else if ((match = NAMED.exec(trimmed)) !== null) {
    const month = MONTHS.findIndex((name) => match?.[2]?.toLowerCase().startsWith(name));
    if (month < 0) return undefined;
    date = { year: Number(match[3]), first: month + 1, second: Number(match[1]), order: null };
    rest = match.slice(4);
  }
  if (date === undefined) return undefined;
  if (rest[0] === undefined) return { ...date, clock: null };
  const clock = clockSeconds(rest[0], rest[1], rest[2], rest[3]);
  return clock === undefined ? undefined : { ...date, clock };
}

/** Read a time of day without a date, as seconds since midnight. */
export function readClock(text: string): number | undefined {
  const match = CLOCK_ONLY.exec(text.trim());
  return match === null ? undefined : clockSeconds(match[1], match[2], match[3], match[4]);
}

/** Whether text looks like a date a person wrote, even one readDate cannot read. */
export function looksLikeDate(text: string): boolean {
  return DATE_LIKE.test(text);
}

/**
 * What the dates of one column say about the date order: "dmy" if some date
 * only makes sense day first, "mdy" if month first, "conflict" if both, and
 * null if they cannot tell.
 */
export function impliedOrder(dates: readonly WrittenDate[]): DateOrder | "conflict" | null {
  const ambiguous = dates.filter((date) => date.order === "ambiguous");
  const dayFirst = ambiguous.some((date) => date.first > 12);
  const monthFirst = ambiguous.some((date) => date.second > 12);
  if (dayFirst && monthFirst) return "conflict";
  return dayFirst ? "dmy" : monthFirst ? "mdy" : null;
}

/** Whether any date in the list needs the date order to be read. */
export function needsOrder(dates: readonly WrittenDate[]): boolean {
  return dates.some((date) => date.order === "ambiguous");
}

/**
 * The instant a written date stands for, in milliseconds on a UTC clock, or
 * undefined if it is not a real calendar date (such as 31/02/2024).
 */
export function toInstant(
  date: WrittenDate,
  order: DateOrder | null,
  clock?: number,
): number | undefined {
  const dayFirst = date.order === "ambiguous" && order === "dmy";
  const month = dayFirst ? date.second : date.first;
  const day = dayFirst ? date.first : date.second;
  const midnight = Date.UTC(date.year, month - 1, day);
  const check = new Date(midnight);
  if (
    check.getUTCFullYear() !== date.year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return undefined;
  }
  return midnight + (clock ?? date.clock ?? 0) * 1000;
}

/** Completed years from a date of birth to a later instant: the age a person would give. */
export function completedYears(birth: number, at: number): number {
  const from = new Date(birth);
  const to = new Date(at);
  const years = to.getUTCFullYear() - from.getUTCFullYear();
  const beforeBirthday =
    to.getUTCMonth() < from.getUTCMonth() ||
    (to.getUTCMonth() === from.getUTCMonth() && to.getUTCDate() < from.getUTCDate());
  return beforeBirthday ? years - 1 : years;
}
