/**
 * The first step of de-identification: what happens to each column of the
 * file, from its name and values and then the user's decisions.
 */
import { looksLikeDate, readClock, readDate, type WrittenDate } from "./calendar.ts";
import { hasLetters, headerKind, identifierValues, isFreeText } from "./identifiers.ts";
import type { Table } from "./table.ts";

/** The user's decision on a column flagged as a suspected Identifier. */
export const IDENTIFIER_DECISIONS = ["keep", "drop"] as const;
export type IdentifierDecision = (typeof IDENTIFIER_DECISIONS)[number];

/** What de-identification can do to a column. */
export const COLUMN_ACTIONS = ["dropped", "kept", "renumbered", "converted"] as const;
export type ColumnAction = (typeof COLUMN_ACTIONS)[number];

/** What de-identification does to one column of the file, for the preview and the Run. */
export interface ColumnChange {
  readonly column: string;
  readonly action: ColumnAction;
  /** For people. Never holds a value from the file. */
  readonly detail: string;
}

/** A column that looks like it holds an Identifier and needs the user's decision. */
export interface SuspectedIdentifier {
  readonly column: string;
  /** Why it was flagged. Never holds a value from the file. */
  readonly reason: string;
}

/** What happens to one column. */
export type Plan =
  | { readonly kind: "keep"; readonly change?: ColumnChange }
  | { readonly kind: "drop"; readonly detail: string }
  | { readonly kind: "suspect"; readonly reason: string }
  | { readonly kind: "id" }
  | { readonly kind: "birth" }
  | { readonly kind: "dates"; readonly dates: readonly (WrittenDate | undefined)[] }
  | { readonly kind: "clock"; readonly clocks: readonly (number | undefined)[] };

export function isMissing(value: string): boolean {
  return value === "" || value === ".";
}

/** Each cell read as a date, undefined where missing, and the rows that are not dates. */
export function readDates(values: readonly string[]): {
  readonly dates: readonly (WrittenDate | undefined)[];
  readonly unread: readonly number[];
} {
  const dates = values.map((value) => (isMissing(value) ? undefined : readDate(value)));
  return {
    dates,
    unread: values.flatMap((value, row) =>
      !isMissing(value) && dates[row] === undefined ? [row] : [],
    ),
  };
}

export function rowList(rows: readonly number[]): string {
  const shown = rows.slice(0, 5).map((row) => String(row + 1));
  const more = rows.length > 5 ? ` and ${String(rows.length - 5)} more` : "";
  return rows.length === 1 ? `row ${shown.join("")}` : `rows ${shown.join(", ")}${more}`;
}

export interface ColumnFacts {
  readonly name: string;
  readonly values: readonly string[];
  readonly isId: boolean;
  readonly isTime: boolean;
  readonly isStandard: boolean;
}

/** Decide what happens to a column from its name and values, before the user's decisions. */
export function classify(column: ColumnFacts, problems: string[]): Plan {
  if (column.isId) return { kind: "id" };
  const header = headerKind(column.name);
  if (header === "name") return { kind: "drop", detail: "holds names" };
  if (header === "free-text") return { kind: "drop", detail: "holds free text" };
  if (header === "birth-date") return { kind: "birth" };

  const present = column.values.filter((value) => !isMissing(value));
  const { dates } = readDates(column.values);
  const clocks = column.values.map((value) => (isMissing(value) ? undefined : readClock(value)));
  const unread = (read: readonly unknown[]) =>
    column.values.flatMap((value, row) =>
      !isMissing(value) && read[row] === undefined ? [row] : [],
    );
  if (present.length > 0 && unread(dates).length === 0) return { kind: "dates", dates };
  if (present.length > 0 && unread(clocks).length === 0) return { kind: "clock", clocks };

  const calendarLike = present.some(
    (value) =>
      readDate(value) !== undefined || readClock(value) !== undefined || looksLikeDate(value),
  );
  if (column.isTime && calendarLike) {
    const rows = unread(dates).filter((row) => unread(clocks).includes(row));
    problems.push(
      `Column ${column.name}: ${rowList(rows)} ${rows.length === 1 ? "is" : "are"} not a calendar date or time like the rest of the column.`,
    );
    return { kind: "keep" };
  }
  if (!column.isStandard && present.some(isFreeText)) {
    return { kind: "drop", detail: "holds free text" };
  }

  const held =
    identifierValues(present, column.isStandard) ??
    (calendarLike ? "calendar dates" : null) ??
    (!column.isStandard && present.some(hasLetters) ? "text that could be names" : null);
  if (header === "identifier") {
    const reason = "its name suggests an Identifier";
    return { kind: "suspect", reason: held === null ? reason : `${reason}, and it holds ${held}` };
  }
  if (held !== null) return { kind: "suspect", reason: `it holds ${held}` };
  return { kind: "keep" };
}

/** Apply the user's decisions to the plans, in the order the decisions were given. */
export function applyDecisions(
  table: Table,
  plans: Plan[],
  decisions: Readonly<Record<string, IdentifierDecision>>,
  problems: string[],
): void {
  for (const [name, decision] of Object.entries(decisions)) {
    const index = table.columns.indexOf(name);
    const plan = plans[index];
    if (plan === undefined) {
      problems.push(`A decision was given for ${name}, which is not a column of the file.`);
      continue;
    }
    if (plan.kind === "suspect") {
      const detail = `your decision (${plan.reason})`;
      plans[index] =
        decision === "drop"
          ? { kind: "drop", detail }
          : { kind: "keep", change: { column: name, action: "kept", detail } };
    } else if (decision === "drop") {
      if (plan.kind !== "drop") plans[index] = { kind: "drop", detail: "your decision" };
    } else if (plan.kind === "drop") {
      problems.push(`Column ${name} ${plan.detail} and is always dropped; it cannot be kept.`);
    } else if (plan.kind !== "keep") {
      problems.push(
        `Column ${name} is converted or dropped during de-identification; it cannot be kept as it is.`,
      );
    }
  }
}
