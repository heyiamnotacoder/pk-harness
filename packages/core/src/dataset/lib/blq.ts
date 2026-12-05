/**
 * Recognising values below the lower limit of quantification (BLQ) at import:
 * a marker written in place of the concentration, or a BLQ flag column.
 */

/**
 * Markers that mean "below the limit of quantification" wherever they appear
 * in place of a concentration, compared ignoring case. "ND" is left out on
 * purpose: it also means "not done". Other markers are given by the user.
 */
export const BLQ_MARKERS = [
  "BLQ",
  "BLOQ",
  "BQL",
  "BLLOQ",
  "LLOQ",
  "<LLOQ",
  "LOQ",
  "<LOQ",
  "NQ",
] as const;

/** How the user describes BLQ values beyond what is recognised by default. */
export interface BlqOptions {
  /** More markers that mean BLQ in the concentration column, compared ignoring case. */
  readonly markers?: readonly string[] | undefined;
  /** The lower limit of quantification, in the concentration's unit, for BLQ records that do not state it. */
  readonly lloq?: number | undefined;
}

/** "<0.5" or "< 0.5": below a stated limit. */
const BELOW_LIMIT = /^<\s*(\d*\.?\d+(?:e[+-]?\d+)?)$/i;

/** A concentration cell read as BLQ: below the limit, which is known when the cell states it. */
export interface BlqReading {
  readonly lloq: number | null;
}

/** Read a concentration cell as a BLQ marker, or undefined if it is not one. */
export function readBlqMarker(text: string, options: BlqOptions): BlqReading | undefined {
  const below = BELOW_LIMIT.exec(text);
  if (below !== null) return { lloq: Number(below[1]) };
  const upper = text.toUpperCase();
  const markers = [...BLQ_MARKERS, ...(options.markers ?? []).map((m) => m.trim().toUpperCase())];
  return markers.includes(upper) ? { lloq: null } : undefined;
}

const FLAG_YES = new Set(["1", "Y", "YES", "TRUE", "T"]);
const FLAG_NO = new Set(["0", "N", "NO", "FALSE", "F", "", "."]);

/** Read a BLQ flag: 1 for below the limit, 0 for not (or missing), undefined if it is neither. */
export function readBlqFlag(text: string): 0 | 1 | undefined {
  const upper = text.trim().toUpperCase();
  if (FLAG_YES.has(upper)) return 1;
  if (FLAG_NO.has(upper)) return 0;
  return undefined;
}

export const BLQ_FLAG_HELP = "use 1 or 0, Y or N, yes or no, true or false";
