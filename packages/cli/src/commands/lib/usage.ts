import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

/** The command line was wrong; the message says how. */
export class UsageError extends Error {
  override readonly name = "UsageError";
}

/** Read repeated KEY=VALUE options into a record. */
export function pairs(
  values: readonly string[],
  option: string,
  example: string,
): Record<string, string> {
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

/** Read a number option such as `--seed 7`; the Tool checks its range. */
export function number(
  value: string | undefined,
  option: string,
  what = "a number",
): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (value.trim() === "" || !Number.isFinite(parsed)) {
    throw new UsageError(`--${option} takes ${what}; got "${value}".`);
  }
  return parsed;
}

/** Only the entries that are set, so absent options never reach the Tool as undefined. */
export function defined(record: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([, value]) =>
        value !== undefined &&
        !(typeof value === "object" && value !== null && Object.keys(value).length === 0),
    ),
  );
}

/** Read a command's JSON file, such as a Model Specification; `what` says what to give instead. */
export async function readJsonFile(file: string, cwd: string, what: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(resolve(cwd, file), "utf8");
  } catch {
    throw new UsageError(`Cannot read ${file}: give ${what}.`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new UsageError(`${file} is not valid JSON.`);
  }
}
