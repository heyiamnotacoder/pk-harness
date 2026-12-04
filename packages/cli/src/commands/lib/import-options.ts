import { resolve } from "node:path";
import { parseArgs } from "node:util";
import type { ImportMapping } from "@pkh/core";
import { pairs, UsageError } from "./usage.ts";

/** The import-dataset Tool's input, as the CLI builds it. The Tool validates it. */
export type ImportInput = Readonly<Record<string, unknown>>;

/** A parsed `pkh import` command line. */
export interface ImportOptions {
  readonly input: ImportInput;
  /** --mapping-file: a file of import settings, under the options given on the command line. */
  readonly mappingFile?: string;
  /** --yes: import without asking, once the preview shows nothing left to decide. */
  readonly confirmed: boolean;
}

/** The user's decision on each suspected Identifier, from --drop and --keep. */
function decisions(drop: readonly string[], keep: readonly string[]): Record<string, string> {
  const both = drop.filter((column) => keep.includes(column));
  if (both.length > 0) {
    throw new UsageError(`Column ${both.join(", ")} cannot be both dropped and kept.`);
  }
  const entries = [
    ...drop.map((column): [string, string] => [column, "drop"]),
    ...keep.map((column): [string, string] => [column, "keep"]),
  ];
  return Object.fromEntries(entries);
}

/** A number option, or undefined when not given. */
function number(value: string | undefined, option: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (value.trim() === "" || !Number.isFinite(parsed)) {
    throw new UsageError(`--${option} takes a number; got "${value}".`);
  }
  return parsed;
}

/** Only the entries that are set, so absent options never reach the Tool as undefined. */
function defined(record: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([, value]) =>
        value !== undefined &&
        !(typeof value === "object" && value !== null && Object.keys(value).length === 0),
    ),
  );
}

/** Turn `pkh import` arguments into the import-dataset Tool's input. */
export function parseImportOptions(args: readonly string[], cwd: string): ImportOptions {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      origin: { type: "string" },
      unit: { type: "string", multiple: true, default: [] },
      map: { type: "string", multiple: true, default: [] },
      "mapping-file": { type: "string" },
      drop: { type: "string", multiple: true, default: [] },
      keep: { type: "string", multiple: true, default: [] },
      "date-order": { type: "string" },
      route: { type: "string" },
      dose: { type: "string" },
      "dose-time": { type: "string" },
      "blq-marker": { type: "string", multiple: true, default: [] },
      lloq: { type: "string" },
      yes: { type: "boolean", short: "y", default: false },
    },
  });
  const [file, ...extra] = positionals;
  if (file === undefined || extra.length > 0) {
    throw new UsageError(
      "pkh import takes one file: pkh import <file> --origin <origin> --unit COL=unit ...",
    );
  }
  if (values.origin === undefined) {
    throw new UsageError("pkh import needs --origin: patient-derived, public or simulated.");
  }
  const amount = number(values.dose, "dose");
  const doseTime = number(values["dose-time"], "dose-time");
  if (doseTime !== undefined && amount === undefined) {
    throw new UsageError("--dose-time goes with --dose, the amount given at that time.");
  }
  const mappingFile = values["mapping-file"];
  return {
    input: {
      file: resolve(cwd, file),
      origin: values.origin,
      units: pairs(values.unit, "unit", "TIME=h"),
      ...defined({
        mapping: pairs(values.map, "map", "DV=conc"),
        identifiers: decisions(values.drop, values.keep),
        dateOrder: values["date-order"],
        route: values.route,
        dose: amount === undefined ? undefined : defined({ amount, time: doseTime }),
        blq: defined({
          markers: values["blq-marker"].length > 0 ? values["blq-marker"] : undefined,
          lloq: number(values.lloq, "lloq"),
        }),
      }),
    },
    ...(mappingFile === undefined ? {} : { mappingFile: resolve(cwd, mappingFile) }),
    confirmed: values.yes,
  };
}

/**
 * The import settings of a mapping file under those on the command line:
 * each column's mapping, unit and decision, and each other setting, comes
 * from the command line when given there.
 */
export function withMappingFile(input: ImportInput, file: ImportMapping): ImportInput {
  const settings: Omit<ImportMapping, "format"> & Partial<Pick<ImportMapping, "format">> = {
    ...file,
  };
  delete settings.format;
  const merged: Record<string, unknown> = { ...defined(settings), ...input };
  for (const key of ["mapping", "units", "identifiers", "blq", "dose"] as const) {
    const fromFile = settings[key];
    const given = input[key];
    if (fromFile !== undefined && typeof given === "object" && given !== null) {
      merged[key] = { ...fromFile, ...given };
    }
  }
  return merged;
}

/** Unconfirmed mapping suggestions, as the options that would apply them. */
export function suggestionOptions(
  suggestions: readonly { standard: string; column: string; unit: string | null }[],
  units: Readonly<Record<string, unknown>>,
): string {
  return suggestions
    .flatMap(({ standard, column, unit }) => [
      `--map ${shellWord(`${standard}=${column}`)}`,
      ...(unit !== null && units[standard] === undefined
        ? [`--unit ${shellWord(`${standard}=${unit}`)}`]
        : []),
    ])
    .join(" ");
}

/** Quote a word for a POSIX shell when it needs it. */
function shellWord(word: string): string {
  return /^[\w=./:%-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}
