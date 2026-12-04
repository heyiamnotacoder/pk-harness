/** Problems with the user's file or its import options, listed for the user. Never quotes a value from the file. */
export class DatasetError extends Error {
  override readonly name = "DatasetError";
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    const [first = "The Dataset has a problem.", ...rest] = problems;
    // The first line stands alone (it becomes a failed Run's summary); the rest follow.
    super(
      rest.length === 0
        ? first
        : `${first} (and ${String(rest.length)} more)\n  ${rest.join("\n  ")}`,
    );
    this.problems = problems;
  }
}
