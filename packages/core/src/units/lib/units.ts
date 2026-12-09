/**
 * The unit vocabulary: symbolic only. Units are parsed, validated and combined
 * here; numeric conversion between units happens in R.
 */

export type BaseDimension =
  | "time"
  | "mass"
  | "amount"
  | "volume"
  | "length"
  | "area"
  | "concentration"
  | "flow"
  | "dimensionless";

/**
 * A base dimension, a product of two for derived units such as AUC, or a
 * reciprocal for rate constants such as λz.
 */
export type Dimension =
  BaseDimension | `${BaseDimension}*${BaseDimension}` | `1/${BaseDimension}` | RateDimension;

/**
 * Rates a unit can be written as directly, beside the base dimensions: rate
 * constants such as "1/h" (a Model's absorption rate constant) and dose rates
 * such as "mg/h" (a Model's maximum elimination rate).
 */
export type RateDimension = "1/time" | "mass/time" | "amount/time";

/** The dimensions a unit written by the user can have. */
export type WrittenDimension = BaseDimension | RateDimension;

export interface Unit {
  /** Canonical symbol, such as "mg/L" or "h". */
  readonly symbol: string;
  readonly dimension: Dimension;
}

export interface ParseUnitOptions {
  /**
   * The dimensions acceptable for the column or parameter being described.
   * Default: the dimensions of Dataset columns (BASE_DIMENSIONS), never a rate.
   */
  readonly expect?: readonly WrittenDimension[];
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

/** Areas, such as a body surface area. */
const AREA: Readonly<Record<string, string>> = {
  m2: "m2",
  "m^2": "m2",
  "m²": "m2",
};

const DIMENSIONLESS: Readonly<Record<string, string>> = {
  "1": "1",
  "%": "%",
};

/** Example symbols per dimension, for error messages. */
const EXAMPLES: Readonly<Record<WrittenDimension, string>> = {
  time: "h, min, d",
  mass: "mg, ug, ng, kg",
  amount: "mmol, umol, nmol",
  volume: "L, mL, dL",
  length: "cm, m",
  area: "m2",
  concentration: "mg/L, ug/mL, ng/mL, umol/L",
  flow: "mL/min, L/h",
  dimensionless: "1, %",
  "1/time": "1/h, 1/min, 1/d",
  "mass/time": "mg/h, ug/min",
  "amount/time": "umol/h, nmol/min",
};

/** How a dimension is named for people, where its own name would read badly. */
const NAMES: Readonly<Partial<Record<WrittenDimension, string>>> = {
  "1/time": "rate constant",
  "mass/time": "dose rate",
  "amount/time": "molar dose rate",
};

function nameOf(dimension: WrittenDimension): string {
  return NAMES[dimension] ?? dimension;
}

const ARTICLE: Readonly<Record<WrittenDimension, string>> = {
  time: "a",
  mass: "a",
  amount: "an",
  volume: "a",
  length: "a",
  area: "an",
  concentration: "a",
  flow: "a",
  dimensionless: "a",
  "1/time": "a",
  "mass/time": "a",
  "amount/time": "a",
};

/** The dimensions of Dataset columns: what parseUnit accepts when nothing else is expected. */
export const BASE_DIMENSIONS: readonly BaseDimension[] = [
  "time",
  "mass",
  "amount",
  "volume",
  "length",
  "area",
  "concentration",
  "flow",
  "dimensionless",
];

function lookupBase(text: string): Unit | undefined {
  const tables: readonly [Readonly<Record<string, string>>, BaseDimension][] = [
    [TIME, "time"],
    [MASS, "mass"],
    [AMOUNT, "amount"],
    [VOLUME, "volume"],
    [LENGTH, "length"],
    [AREA, "area"],
    [DIMENSIONLESS, "dimensionless"],
  ];
  for (const [table, dimension] of tables) {
    const symbol = table[text];
    if (symbol !== undefined) return { symbol, dimension };
  }
  return undefined;
}

/** The two base units of a ratio such as "ng/mL", or undefined if text is not one. */
function ratioParts(
  text: string,
): { readonly numerator: Unit; readonly denominator: Unit } | undefined {
  const parts = text.split("/");
  if (parts.length !== 2) return undefined;
  const [top, bottom] = parts.map((part) => part.trim());
  if (top === undefined || bottom === undefined) return undefined;
  const numerator = lookupBase(top);
  const denominator = lookupBase(bottom);
  if (numerator === undefined || denominator === undefined) return undefined;
  return { numerator, denominator };
}

function lookupRatio(text: string): Unit | undefined {
  const parts = ratioParts(text);
  if (parts === undefined) return undefined;
  const { numerator, denominator } = parts;
  const symbol = `${numerator.symbol}/${denominator.symbol}`;
  if (
    (numerator.dimension === "mass" || numerator.dimension === "amount") &&
    denominator.dimension === "volume"
  ) {
    return { symbol, dimension: "concentration" };
  }
  if (denominator.dimension === "time") {
    if (numerator.dimension === "volume") return { symbol, dimension: "flow" };
    if (numerator.dimension === "mass") return { symbol, dimension: "mass/time" };
    if (numerator.dimension === "amount") return { symbol, dimension: "amount/time" };
  }
  return undefined;
}

/** A rate constant such as "1/h", or undefined if text is not one. */
function lookupRateConstant(text: string): Unit | undefined {
  const match = /^1\s*\/\s*(.+)$/.exec(text);
  const time = match?.[1] === undefined ? undefined : lookupBase(match[1].trim());
  if (time?.dimension !== "time") return undefined;
  return { symbol: `1/${time.symbol}`, dimension: "1/time" };
}

/** Describe acceptable units for people, such as "a time unit such as h, min, d". */
export function describeUnits(dimensions: readonly WrittenDimension[]): string {
  return dimensions
    .map(
      (dimension) =>
        `${ARTICLE[dimension]} ${nameOf(dimension)} unit such as ${EXAMPLES[dimension]}`,
    )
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
  const unit = lookupRateConstant(trimmed) ?? lookupBase(trimmed) ?? lookupRatio(trimmed);
  const expected = options.expect ?? BASE_DIMENSIONS;
  if (unit === undefined) {
    throw new UnitError(`Unrecognised unit "${trimmed}". Use ${describeUnits(expected)}.`);
  }
  if (!(expected as readonly string[]).includes(unit.dimension)) {
    throw new UnitError(
      `"${trimmed}" is ${ARTICLE[unit.dimension as WrittenDimension]} ${nameOf(unit.dimension as WrittenDimension)} unit; expected ${describeUnits(expected)}.`,
    );
  }
  return unit;
}

/**
 * Whether a dose, dose rate or concentration counts mass or moles; null for
 * units that count neither. Converting between the two needs a molecular
 * weight, which pk-harness does not apply.
 */
export function substanceOf(unit: Unit): "mass" | "amount" | null {
  switch (unit.dimension) {
    case "mass":
    case "mass/time":
      return "mass";
    case "amount":
    case "amount/time":
      return "amount";
    case "concentration":
      return substanceOf(splitConcentration(unit).quantity);
    default:
      return null;
  }
}

/** The unit of a product of two quantities, such as concentration × time for an AUC. */
export function multiplyUnits(a: Unit, b: Unit): Unit {
  return {
    symbol: `${a.symbol}*${b.symbol}`,
    dimension: `${a.dimension}*${b.dimension}` as Dimension,
  };
}

/** The units an NCA parameter is reported in, given the Dataset's units. */
export interface PkParameterUnits {
  readonly concentration: Unit;
  readonly time: Unit;
  /** Areas under the curve: time × concentration. */
  readonly auc: Unit;
  /** Percentages such as AUC%extrapolated. */
  readonly percent: Unit;
  /** Dimensionless ratios such as the accumulation index: "1", as in UCUM. */
  readonly ratio: Unit;
  /** Rate constants such as λz: 1/time. */
  readonly rateConstant: Unit;
  /** Clearance: the concentration's volume unit per time unit. */
  readonly clearance: Unit;
  /** Volume of distribution: the concentration's volume unit. */
  readonly volume: Unit;
  /**
   * The unit doses must be expressed in for clearance and volume to come out in
   * the units above: the concentration's mass or amount unit. R converts the
   * dose to it (numeric conversion happens in R).
   */
  readonly doseBasis: Unit;
}

/** Split a concentration such as "ng/mL" into its mass or amount and its volume. */
function splitConcentration(concentration: Unit): {
  readonly quantity: Unit;
  readonly volume: Unit;
} {
  const parts = ratioParts(concentration.symbol);
  if (concentration.dimension !== "concentration" || parts === undefined) {
    throw new UnitError(
      `"${concentration.symbol}" is not a concentration unit; expected ${describeUnits(["concentration"])}.`,
    );
  }
  return { quantity: parts.numerator, volume: parts.denominator };
}

/**
 * Units of the NCA parameters, derived from the Dataset's time, concentration
 * and dose units. Throws UnitError when the dose cannot be expressed in the
 * concentration's units: a dose in mass with a molar concentration, or the
 * reverse, would need a molecular weight.
 */
export function pkParameterUnits(units: {
  readonly time: Unit;
  readonly concentration: Unit;
  readonly dose: Unit;
}): PkParameterUnits {
  const { time, concentration, dose } = units;
  if (time.dimension !== "time") {
    throw new UnitError(
      `"${time.symbol}" is not a time unit; expected ${describeUnits(["time"])}.`,
    );
  }
  const { quantity, volume } = splitConcentration(concentration);
  if (dose.dimension !== quantity.dimension) {
    const kind = (dimension: Dimension) => (dimension === "amount" ? "molar" : dimension);
    throw new UnitError(
      `The dose is in ${dose.symbol} (${kind(dose.dimension)}) but concentrations are in ${concentration.symbol} (${kind(quantity.dimension)}); converting between mass and molar units needs a molecular weight, which pk-harness does not apply. Give doses and concentrations both in mass or both in molar units.`,
    );
  }
  return {
    concentration,
    time,
    auc: multiplyUnits(time, concentration),
    percent: { symbol: "%", dimension: "dimensionless" },
    ratio: { symbol: "1", dimension: "dimensionless" },
    rateConstant: { symbol: `1/${time.symbol}`, dimension: "1/time" },
    clearance: { symbol: `${volume.symbol}/${time.symbol}`, dimension: "flow" },
    volume,
    doseBasis: quantity,
  };
}
