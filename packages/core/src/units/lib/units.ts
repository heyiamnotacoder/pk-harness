/**
 * The unit vocabulary: symbolic only. Units are parsed, validated and combined
 * here; numeric conversion between units happens in R.
 */

export type BaseDimension =
  "time" | "mass" | "amount" | "volume" | "length" | "concentration" | "flow" | "dimensionless";

/** A base dimension, or a product of two for derived units such as AUC. */
export type Dimension = BaseDimension | `${BaseDimension}*${BaseDimension}`;

export interface Unit {
  /** Canonical symbol, such as "mg/L" or "h". */
  readonly symbol: string;
  readonly dimension: Dimension;
}

export interface ParseUnitOptions {
  /** The dimensions acceptable for the column being described. */
  readonly expect?: readonly BaseDimension[];
}

export class UnitError extends Error {
  override readonly name = "UnitError";
}

const TIME: Readonly<Record<string, string>> = {
  s: "s",
  sec: "s",
  second: "s",
  seconds: "s",
  min: "min",
  minute: "min",
  minutes: "min",
  h: "h",
  hr: "h",
  hrs: "h",
  hour: "h",
  hours: "h",
  d: "d",
  day: "d",
  days: "d",
  wk: "wk",
  week: "wk",
  weeks: "wk",
  y: "y",
  yr: "y",
  year: "y",
  years: "y",
};

const MASS: Readonly<Record<string, string>> = {
  pg: "pg",
  ng: "ng",
  ug: "ug",
  µg: "ug",
  μg: "ug",
  mcg: "ug",
  mg: "mg",
  g: "g",
  kg: "kg",
};

const AMOUNT: Readonly<Record<string, string>> = {
  pmol: "pmol",
  nmol: "nmol",
  umol: "umol",
  µmol: "umol",
  μmol: "umol",
  mmol: "mmol",
  mol: "mol",
};

const VOLUME: Readonly<Record<string, string>> = {
  uL: "uL",
  µL: "uL",
  mL: "mL",
  ml: "mL",
  dL: "dL",
  dl: "dL",
  L: "L",
  l: "L",
};

const LENGTH: Readonly<Record<string, string>> = {
  mm: "mm",
  cm: "cm",
  m: "m",
};

const DIMENSIONLESS: Readonly<Record<string, string>> = {
  "1": "1",
  "%": "%",
};

/** Example symbols per dimension, for error messages. */
const EXAMPLES: Readonly<Record<BaseDimension, string>> = {
  time: "h, min, d",
  mass: "mg, ug, ng, kg",
  amount: "mmol, umol, nmol",
  volume: "L, mL, dL",
  length: "cm, m",
  concentration: "mg/L, ug/mL, ng/mL, umol/L",
  flow: "mL/min, L/h",
  dimensionless: "1, %",
};

const ARTICLE: Readonly<Record<BaseDimension, string>> = {
  time: "a",
  mass: "a",
  amount: "an",
  volume: "a",
  length: "a",
  concentration: "a",
  flow: "a",
  dimensionless: "a",
};

function lookupBase(text: string): Unit | undefined {
  const tables: readonly [Readonly<Record<string, string>>, BaseDimension][] = [
    [TIME, "time"],
    [MASS, "mass"],
    [AMOUNT, "amount"],
    [VOLUME, "volume"],
    [LENGTH, "length"],
    [DIMENSIONLESS, "dimensionless"],
  ];
  for (const [table, dimension] of tables) {
    const symbol = table[text];
    if (symbol !== undefined) return { symbol, dimension };
  }
  return undefined;
}

function lookupRatio(text: string): Unit | undefined {
  const parts = text.split("/");
  if (parts.length !== 2) return undefined;
  const [top, bottom] = parts.map((part) => part.trim());
  if (top === undefined || bottom === undefined) return undefined;
  const numerator = lookupBase(top);
  const denominator = lookupBase(bottom);
  if (numerator === undefined || denominator === undefined) return undefined;
  const symbol = `${numerator.symbol}/${denominator.symbol}`;
  if (
    (numerator.dimension === "mass" || numerator.dimension === "amount") &&
    denominator.dimension === "volume"
  ) {
    return { symbol, dimension: "concentration" };
  }
  if (numerator.dimension === "volume" && denominator.dimension === "time") {
    return { symbol, dimension: "flow" };
  }
  return undefined;
}

/** Describe acceptable units for people, such as "a time unit such as h, min, d". */
export function describeUnits(dimensions: readonly BaseDimension[]): string {
  return dimensions
    .map((dimension) => `${ARTICLE[dimension]} ${dimension} unit such as ${EXAMPLES[dimension]}`)
    .join(" or ");
}

/**
 * Parse a unit written by the user, such as "mg/L", "hr" or "µg", into its
 * canonical symbol and dimension. Throws UnitError naming the accepted units
 * when the text is not a known unit or is not of an expected dimension.
 */
export function parseUnit(text: string, options: ParseUnitOptions = {}): Unit {
  const trimmed = text.trim();
  if (trimmed === "") throw new UnitError("A unit is required but was empty.");
  const unit = lookupBase(trimmed) ?? lookupRatio(trimmed);
  const expected = options.expect;
  if (unit === undefined) {
    const accepted = expected ?? (Object.keys(EXAMPLES) as BaseDimension[]);
    throw new UnitError(`Unrecognised unit "${trimmed}". Use ${describeUnits(accepted)}.`);
  }
  if (expected !== undefined && !(expected as readonly string[]).includes(unit.dimension)) {
    throw new UnitError(
      `"${trimmed}" is ${ARTICLE[unit.dimension as BaseDimension]} ${unit.dimension} unit; expected ${describeUnits(expected)}.`,
    );
  }
  return unit;
}

/** The unit of a product of two quantities, such as concentration × time for an AUC. */
export function multiplyUnits(a: Unit, b: Unit): Unit {
  return {
    symbol: `${a.symbol}*${b.symbol}`,
    dimension: `${a.dimension}*${b.dimension}` as Dimension,
  };
}
