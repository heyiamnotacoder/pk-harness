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

/** Turn `pkh import` arguments into the import-dataset Tool's input. The Tool validates it. */
export function parseImportOptions(args: readonly string[], cwd: string): unknown {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      origin: { type: "string" },
      unit: { type: "string", multiple: true, default: [] },
      map: { type: "string", multiple: true, default: [] },
    },
  });
  const [file, ...extra] = positionals;
  if (file === undefined || extra.length > 0) {
    throw new UsageError(
      "pkh import takes one file: pkh import <file> --origin <origin> --unit COL=unit ...",
    );
  }
  if (values.origin === undefined) {
    throw new UsageError("pkh import needs --origin: public or simulated.");
  }
  const mapping = pairs(values.map, "map", "DV=conc");
  return {
    file: resolve(cwd, file),
    origin: values.origin,
    units: pairs(values.unit, "unit", "TIME=h"),
    ...(Object.keys(mapping).length > 0 ? { mapping } : {}),
  };
}
