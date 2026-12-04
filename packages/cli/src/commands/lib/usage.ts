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
