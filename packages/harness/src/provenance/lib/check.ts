// The provenance check (D20): every number in an Agent answer must trace to
// something the Agent was shown or wrote down itself.
import type { UntracedNumber } from "../misbehaviour.ts";
import { findNumbers, type WrittenNumber } from "./numbers.ts";
import { resultsIn } from "./rules.ts";

/** A number of the answer that the check looked at. */
export interface CheckedNumber {
  /** The number as written, with its sign and exponent but without a unit. */
  readonly text: string;
  readonly value: number;
  /** Where it is in the answer (UTF-16 code units, `end` exclusive). */
  readonly start: number;
  readonly end: number;
  readonly traced: boolean;
}

export interface ProvenanceReport {
  /** Every number the check looked at, in the order written. Dates, names and counts are not among them. */
  readonly numbers: readonly CheckedNumber[];
  /** One misbehaviour for each untraced number. */
  readonly misbehaviour: readonly UntracedNumber[];
}

/**
 * Check which numbers in `answer` trace to `shown`: everything the Agent was
 * shown or wrote down before it answered (the user's messages, the inputs of
 * its own tool calls and the results sent back to it, each as text; JSON
 * results as their JSON text).
 *
 * A number traces when some number in `shown` equals it after rounding to the
 * precision written: "12.3" traces to 12.3456, "1.23e-4" to 0.00012345, and
 * "150" to 145.2 (trailing zeros of a whole number with two or more
 * significant figures are rounding). A percentage also traces to its fraction.
 * Signs must agree. Units and thousands separators are ignored, but a value
 * the Agent converted to another unit does not trace: it calculated it.
 * Dates, times, names ("AUC0-24", "t1/2"), versions, ordinals, enumerators
 * ("Subject 12", "Run 0003"), list markers, citations, links and small whole
 * numbers without a unit ("3 points") are not results and are not checked.
 */
export function checkProvenance(answer: string, shown: readonly string[]): ProvenanceReport {
  const known = shownValues(shown);
  const numbers = resultsIn(answer, findNumbers(answer)).map((number) => ({
    text: number.text,
    value: number.value,
    start: number.start,
    end: number.end,
    traced: traces(number, known),
  }));
  return {
    numbers,
    misbehaviour: numbers
      .filter((number) => !number.traced)
      .map(({ text, value, start, end }) => ({
        kind: "untraced_number",
        text,
        value,
        start,
        end,
      })),
  };
}

/**
 * Every value written in `shown`, sorted. Generous on purpose: a grouped
 * number also gives its groups, since "[1,234,567]" in JSON is three numbers.
 */
function shownValues(shown: readonly string[]): number[] {
  const values: number[] = [];
  for (const text of shown) {
    for (const number of findNumbers(text)) {
      values.push(number.value);
      if (number.grouped) {
        for (const group of number.text.split(/[,\u2009\u202F]/u)) values.push(Number(group));
      }
    }
  }
  return values.filter(Number.isFinite).sort((a, b) => a - b);
}

function traces(number: WrittenNumber, known: readonly number[]): boolean {
  const half = number.place / 2;
  return (
    hasWithin(known, number.value, half) ||
    (number.percent && hasWithin(known, number.value / 100, half / 100))
  );
}

/** Whether sorted `values` holds one within `half` of `target`, allowing for binary floating point. */
function hasWithin(values: readonly number[], target: number, half: number): boolean {
  const tolerance = half * (1 + 1e-9) + Math.abs(target) * 1e-12;
  const low = target - tolerance;
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((values[mid] ?? Infinity) < low) lo = mid + 1;
    else hi = mid;
  }
  const candidate = values[lo];
  return candidate !== undefined && candidate <= target + tolerance;
}
