/**
 * Column-mapping suggestions from column names alone (D35, milestone 1: no
 * Agent). A suggestion is only ever shown for the user to confirm or correct;
 * the import itself uses only the mapping the user gave.
 */
import { parseUnit, UnitError } from "../../units/index.ts";
import { STANDARD_COLUMNS, STANDARD_UNITS, type StandardColumn } from "./dataset.ts";

/** A suggested source column for one standard column. */
export interface MappingSuggestion {
  readonly standard: StandardColumn;
  /** The file's column, by its name as written in the file. */
  readonly column: string;
  /** The unit written in the column's header, such as "h" in "Time (h)", when it is one the column accepts. */
  readonly unit: string | null;
}

/**
 * Names that suggest each standard column, after lower-casing and dropping
 * everything but letters and digits ("Conc." and "conc" are the same).
 * Earlier names are better matches.
 */
const NAMES: Readonly<Record<StandardColumn, readonly string[]>> = {
  ID: [
    "id",
    "subject",
    "subjectid",
    "subj",
    "subjid",
    "usubjid",
    "sid",
    "patient",
    "patientid",
    "pt",
    "ptid",
    "animal",
    "animalid",
    "individual",
    "mrn",
    "uhid",
  ],
  TIME: [
    "time",
    "t",
    "tafd",
    "tsfd",
    "atime",
    "actualtime",
    "sampletime",
    "samplingtime",
    "elapsedtime",
    "hours",
    "hour",
    "hrs",
    "hr",
  ],
  DV: [
    "dv",
    "conc",
    "concentration",
    "cp",
    "c",
    "plasmaconc",
    "plasmaconcentration",
    "serumconc",
    "serumconcentration",
    "level",
    "druglevel",
    "obs",
    "observation",
  ],
  AMT: ["amt", "dose", "amount", "doseamt", "doseamount"],
  EVID: ["evid", "eventid"],
  MDV: ["mdv"],
  CMT: ["cmt", "compartment"],
  DUR: ["dur", "duration", "infusionduration", "infdur", "tinf", "infusiontime"],
  BLQ: ["blq", "bloq", "bql", "blqflag", "bloqflag", "bqlflag", "belowlloq", "cens", "censored"],
  LLOQ: ["lloq", "loq", "limitofquantification", "lowerlimitofquantification"],
};

/** A trailing unit in brackets: "Conc (ng/mL)" or "Time [h]". */
const HEADER_UNIT = /^(.*?)\s*[([]\s*([^()[\]]+?)\s*[)\]]\s*$/;

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** A trailing unit after an underscore or space: "Dose_mg" or "Time h". */
const SUFFIX_UNIT = /^(.+?)[_\s]+([^_\s]+)$/;

/**
 * The ways to read a header: its whole name, and its name without a unit
 * written in brackets or as a last word. A last word only counts as a unit if
 * the standard column accepts it, so "Plasma_conc" is not read as "Plasma".
 */
function readings(
  column: string,
): { readonly name: string; readonly unit: string | null; readonly suffix: boolean }[] {
  const bracketed = HEADER_UNIT.exec(column);
  if (bracketed !== null)
    return [{ name: bracketed[1] ?? column, unit: bracketed[2] ?? null, suffix: false }];
  const suffixed = SUFFIX_UNIT.exec(column);
  return [
    { name: column, unit: null, suffix: false },
    ...(suffixed === null
      ? []
      : [{ name: suffixed[1] ?? column, unit: suffixed[2] ?? null, suffix: true }]),
  ];
}

/** The header's unit, if it is one the standard column accepts. */
function acceptedUnit(standard: StandardColumn, text: string | null): string | null {
  const expect = STANDARD_UNITS[standard];
  if (text === null || expect === undefined) return null;
  try {
    return parseUnit(text, { expect }).symbol;
  } catch (error) {
    if (error instanceof UnitError) return null;
    throw error;
  }
}

/**
 * Suggest a file column for each standard column that is neither mapped nor
 * present under its own name. Each column is suggested at most once, for the
 * standard column it matches best; ties go to the earlier column of the file.
 */
export function suggestMapping(
  columns: readonly string[],
  mapping: Readonly<Partial<Record<StandardColumn, string>>>,
): MappingSuggestion[] {
  const taken = new Set<string>([
    ...Object.values(mapping),
    ...columns.filter((column) => (STANDARD_COLUMNS as readonly string[]).includes(column)),
  ]);
  const open = STANDARD_COLUMNS.filter(
    (standard) => mapping[standard] === undefined && !columns.includes(standard),
  );
  const candidates = columns
    .filter((column) => !taken.has(column))
    .flatMap((column) =>
      readings(column).flatMap(({ name, unit, suffix }) =>
        open.flatMap((standard) => {
          const rank = NAMES[standard].indexOf(normalise(name));
          if (rank < 0 || (suffix && acceptedUnit(standard, unit) === null)) return [];
          return [{ standard, column, rank, unitText: unit }];
        }),
      ),
    )
    .sort((a, b) => a.rank - b.rank || columns.indexOf(a.column) - columns.indexOf(b.column));

  const chosen = new Map<StandardColumn, MappingSuggestion>();
  const used = new Set<string>();
  for (const { standard, column, unitText } of candidates) {
    if (chosen.has(standard) || used.has(column)) continue;
    chosen.set(standard, { standard, column, unit: acceptedUnit(standard, unitText) });
    used.add(column);
  }
  return STANDARD_COLUMNS.flatMap((standard) => {
    const suggestion = chosen.get(standard);
    return suggestion === undefined ? [] : [suggestion];
  });
}

/**
 * The unit written in a column's header, such as "ng/mL" in "Conc (ng/mL)",
 * "mg" in "Dose_mg" or "h" in "Time h", when pk-harness reads it as a unit of
 * any kind. Null when the header holds none.
 */
export function headerUnit(column: string): string | null {
  for (const { unit } of readings(column)) {
    if (unit === null) continue;
    try {
      return parseUnit(unit).symbol;
    } catch (error) {
      if (!(error instanceof UnitError)) throw error;
    }
  }
  return null;
}

/** The standard column a column's name suggests on its own, such as ID for "Subject". */
export function standardColumnNamed(column: string): StandardColumn | null {
  for (const { name } of readings(column)) {
    const standard = STANDARD_COLUMNS.find((s) => NAMES[s].includes(normalise(name)));
    if (standard !== undefined) return standard;
  }
  return null;
}
