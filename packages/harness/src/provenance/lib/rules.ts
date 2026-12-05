// Which numbers in an answer the provenance check looks at. Results are
// checked; numbers that name, count or date things are not. Each rule below is
// tested in tests/check.test.ts.
import type { WrittenNumber } from "./numbers.ts";

const MONTH =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?!\\p{L})\\.?";
const DAY = "\\d{1,2}(?:st|nd|rd|th)?(?!\\d)";

/** Spans of text whose numbers are never results. */
const NOT_RESULTS: readonly RegExp[] = [
  // Links.
  /https?:\/\/\S+/gu,
  // ISO dates, with an optional time.
  /\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?/gu,
  // Dates such as 04/12/2026 or 4.12.26.
  /\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/gu,
  // Clock times.
  /\b\d{1,2}:\d{2}(?::\d{2})?\b/gu,
  // Dates with a month name: "4 December 2026", "December 4, 2026", "Dec 2026".
  new RegExp(`\\b${DAY}\\s+${MONTH}(?:,?\\s+\\d{4})?`, "gu"),
  new RegExp(`\\b${MONTH}\\s+(?:${DAY}(?:,?\\s+\\d{4})?|\\d{4})`, "gu"),
  // Dotted versions and section numbers: "0.12.1", "2.3.1".
  /\b\d+(?:\.\d+){2,}\b/gu,
  // Citations: "[12]". Not "[85, 125]", which is more likely an interval.
  /\[\d{1,3}\]/gu,
  // List and heading markers at the start of a line: "1. ", "12) ", "## 3. ".
  /^[ \t]*(?:[#>]+[ \t]*)?\d+[.)](?=[ \t])/gmu,
];

/** Characters that join a name to a number written right after it: "AUC0-24", "t1/2", "run-0003". */
const NAME_CHARACTER = /[\p{L}\p{N}_\-–/'’]/u;
const LETTER = /\p{L}/u;

/** Ordinals: "1st", "23rd". */
const ORDINAL = /^(?:st|nd|rd|th)(?![\p{L}\p{N}])/u;

/** Words after which a whole number numbers something: "Subject 12", "Run 0003", "#7". */
const ENUMERATOR =
  /(?:\b(?:subjects?|patients?|participants?|individuals?|ids?|runs?|steps?|days?|weeks?|months?|cycles?|periods?|visits?|occasions?|arms?|cohorts?|groups?|fig\.?|figures?|tables?|sections?|rows?|columns?|lines?|items?|options?|versions?|no\.|numbers?)\s*#?|#)\s*$/iu;

/** The largest whole number that, followed by a word that is not a unit, counts things ("3 points") rather than being a result. */
const LARGEST_COUNT = 10;

/** The numbers in `text` the provenance check applies to. */
export function resultsIn(text: string, numbers: readonly WrittenNumber[]): WrittenNumber[] {
  const excluded = excludedSpans(text);
  return numbers.filter(
    (number) =>
      !excluded.some(([start, end]) => number.start < end && start < number.end) &&
      !isPartOfName(text, number) &&
      !ORDINAL.test(text.slice(number.end)) &&
      !(number.whole && ENUMERATOR.test(text.slice(0, number.start))) &&
      !isCount(text, number),
  );
}

function excludedSpans(text: string): (readonly [number, number])[] {
  return NOT_RESULTS.flatMap((pattern) =>
    [...text.matchAll(pattern)].map(
      (match) => [match.index, match.index + match[0].length] as const,
    ),
  );
}

/** Written straight after a name, with no space: "C2", "AUC0-24", "t1/2", "COVID-19". */
function isPartOfName(text: string, number: WrittenNumber): boolean {
  for (let index = number.start - 1; index >= 0; index--) {
    const character = text.charAt(index);
    if (!NAME_CHARACTER.test(character)) return false;
    if (LETTER.test(character)) return true;
  }
  return false;
}

/**
 * A small whole number followed by a word that is not a unit: "3 points",
 * "2 Runs", "10 of them". "Tmax was 1." and "2 h" are checked.
 */
function isCount(text: string, number: WrittenNumber): boolean {
  return (
    number.whole &&
    !number.grouped &&
    number.value >= 0 &&
    number.value <= LARGEST_COUNT &&
    !number.unit &&
    !number.percent &&
    FOLLOWED_BY_WORD.test(text.slice(number.end))
  );
}

const FOLLOWED_BY_WORD = /^\s+\p{L}/u;
