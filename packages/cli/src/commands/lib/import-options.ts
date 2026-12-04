import { resolve } from "node:path";
import { parseArgs } from "node:util";

/** The command line was wrong; the message says how. */
export class UsageError extends Error {
  override readonly name = "UsageError";
}

function pairs(values: readonly string[], option: string, example: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const value of values) {
    const equals = value.indexOf("=");
    if (equals <= 0 || equals === value.length - 1) {
      throw new UsageError(
        `--${option} takes KEY=VALUE, such as --${option} ${example}; got "${value}".`,
      );
    }
    result[value.slice(0, equals).trim()] = value.slice(equals + 1).trim();
  }
  return result;
}

/** A parsed `pkh import` command line. */
export interface ImportOptions {
  /** The import-dataset Tool's input. The Tool validates it. */
  readonly input: Readonly<Record<string, unknown>>;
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

/** Turn `pkh import` arguments into the import-dataset Tool's input. */
export function parseImportOptions(args: readonly string[], cwd: string): ImportOptions {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      origin: { type: "string" },
      unit: { type: "string", multiple: true, default: [] },
      map: { type: "string", multiple: true, default: [] },
      drop: { type: "string", multiple: true, default: [] },
      keep: { type: "string", multiple: true, default: [] },
      "date-order": { type: "string" },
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
  const mapping = pairs(values.map, "map", "DV=conc");
  const identifiers = decisions(values.drop, values.keep);
  const dateOrder = values["date-order"];
  return {
    input: {
      file: resolve(cwd, file),
      origin: values.origin,
      units: pairs(values.unit, "unit", "TIME=h"),
      ...(Object.keys(mapping).length > 0 ? { mapping } : {}),
      ...(Object.keys(identifiers).length > 0 ? { identifiers } : {}),
      ...(dateOrder === undefined ? {} : { dateOrder }),
    },
    confirmed: values.yes,
  };
}
