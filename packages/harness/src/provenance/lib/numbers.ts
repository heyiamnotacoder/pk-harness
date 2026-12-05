// Finding numbers in text, as written: their value, where they are, and the
// precision they were written to.

/** One number as written in a text. */
export interface WrittenNumber {
  /** The number as written: sign, digits, separators and exponent; no unit. */
  readonly text: string;
  readonly value: number;
  readonly start: number;
  readonly end: number;
  /**
   * The place of the last digit written, so the number stands for any value
   * within half of it: 0.1 for "12.3", 10 for "150", 1e-5 for "1.2e-4".
   */
  readonly place: number;
  /** Written with neither decimals nor an exponent, such as "3" or "12,000". */
  readonly whole: boolean;
  /** Digits grouped by thousands separators, such as "12,345". */
  readonly grouped: boolean;
  /** Followed by a percent sign. */
  readonly percent: boolean;
  /** Followed by a unit, such as "mg/L" or "h". */
  readonly unit: boolean;
}

const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
/** Thousands separators: comma, thin space and narrow no-break space. */
const SEPARATOR = String.raw`[,\u2009\u202F]`;
const SEPARATORS = new RegExp(SEPARATOR, "gu");
/** A power of ten after "10": "^-3", "^(-3)", "⁻³". */
const POWER = String.raw`(?:\^\(?[-−+]?\d+\)?|[⁺⁻]?[${SUPERSCRIPTS}]+)`;

const NUMBER = new RegExp(
  [
    String.raw`(?<sign>[-−+]?)`,
    String.raw`(?<mantissa>(?:\d{1,3}(?:${SEPARATOR}\d{3})+(?!\d)|\d+)(?:\.\d+)?|(?<![\p{L}\p{N}])\.\d+)`,
    String.raw`(?<exponent>[eE][-−+]?\d+(?!\d)`,
    String.raw`|\s?[×x·*]\s?10${POWER}`,
    // A bare power of ten: "10⁻³", "10^-3".
    String.raw`|(?<=(?<![\d.])10)${POWER})?`,
  ].join(""),
  "gu",
);
const BARE_POWER = new RegExp(`^${POWER}$`, "u");

/** A character that makes a following `-` or `+` part of a word or a range, not a sign. */
const JOINS_SIGN = /[\p{L}\p{N}_)\]]/u;

/** Units that may follow a number, so that "2 h" is a quantity and "2 Runs" a count. */
const UNIT =
  /^\s?(?:\/|(?:[pnµμumcdk]?(?:g|L|l|mol|M)|IU|U|h|hrs?|hours?|mins?|minutes?|s|secs?|seconds?|d|days?|wks?|weeks?|months?|yrs?|years?)(?![\p{L}\p{N}]))/u;
const PERCENT = /^\s?[%‰]/u;

/** Every number written in `text`, in order. */
export function findNumbers(text: string): WrittenNumber[] {
  const numbers: WrittenNumber[] = [];
  for (const match of text.matchAll(NUMBER)) {
    const groups = match.groups ?? {};
    let sign = groups.sign ?? "";
    const mantissa = groups.mantissa ?? "";
    const exponentText = groups.exponent ?? "";
    let start = match.index;
    // "10-20" is a range and "run-0003" a name: their hyphen is not a minus sign.
    if (sign !== "" && start > 0 && JOINS_SIGN.test(text.charAt(start - 1))) {
      sign = "";
      start += 1;
    }
    const end = match.index + match[0].length;
    // "10⁻³" is 1 × 10⁻³.
    const digits = BARE_POWER.test(exponentText) ? "1" : mantissa.replace(SEPARATORS, "");
    const exponent = exponentOf(exponentText);
    const negative = sign === "-" || sign === "−";
    const value = Number(`${negative ? "-" : ""}${digits}e${String(exponent)}`);
    const after = text.slice(end);
    numbers.push({
      text: text.slice(start, end),
      value,
      start,
      end,
      place: placeOf(digits, exponentText === "" ? undefined : exponent),
      whole: !digits.includes(".") && exponentText === "",
      grouped: digits !== mantissa,
      percent: PERCENT.test(after),
      unit: UNIT.test(after),
    });
  }
  return numbers;
}

/** The power of ten of an exponent as written ("e-3", "× 10^-3", "×10⁻³"); 0 when none. */
function exponentOf(written: string): number {
  if (written === "") return 0;
  const power = /^[eE]/u.test(written)
    ? written.slice(1)
    : written.replace(/^[^\d^⁺⁻⁰¹²³⁴⁵⁶⁷⁸⁹]*10/u, "").replace(/^\^\(?/u, "");
  const normal = power
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/gu, (digit) => String(SUPERSCRIPTS.indexOf(digit)))
    .replace(/[⁻−]/gu, "-")
    .replace(/⁺/gu, "+")
    .replace(/\)$/u, "");
  return Number(normal);
}

/**
 * The place of the last digit written. Trailing zeros of a whole number, and
 * the power of ten of a whole mantissa, are rounding when at least two
 * significant figures are written ("150", "12000", "12e3"); with fewer
 * ("100", "20", "1e3") the number is taken as exact to the unit.
 */
function placeOf(digits: string, exponent: number | undefined): number {
  const point = digits.indexOf(".");
  if (point >= 0) return 10 ** (-(digits.length - point - 1) + (exponent ?? 0));
  const significant = digits.replace(/^0+/u, "");
  const trailingZeros = significant.length - significant.replace(/0+$/u, "").length;
  const figures = significant.length - trailingZeros;
  const power = trailingZeros + (exponent ?? 0);
  if (figures >= 2) return 10 ** power;
  return power > 0 ? 1 : 10 ** power;
}

/** The groups of a number written with thousands separators: "1,234,567" gives 1, 234 and 567. */
export function groupsOf(number: WrittenNumber): number[] {
  return number.grouped ? number.text.split(SEPARATORS).map(Number) : [];
}
