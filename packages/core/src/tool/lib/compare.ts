import type { RunDraft } from "../../project/index.ts";

/** One place where a rerun's outcome differs from the recorded one. */
export interface RunDifference {
  /** Where, such as `output.subjects[0].cmax`, `files["dataset/dataset.csv"]` or `status`. */
  readonly path: string;
  /** The recorded value; undefined when the record has none there. */
  readonly recorded: unknown;
  /** The rerun's value; undefined when the rerun has none there. */
  readonly rerun: unknown;
}

/** What is compared between a Run and its rerun: everything the Run produced. */
export interface ComparableOutcome {
  readonly status: RunDraft["status"];
  readonly summary: string;
  readonly output?: unknown;
  readonly error?: { readonly message: string };
  readonly datasetFingerprint: string | null;
  /** File contents by Project-relative path. */
  readonly files: Readonly<Record<string, string>>;
  /** The Run's own files' contents, by name. */
  readonly runFiles: Readonly<Record<string, string>>;
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

function child(path: string, key: string | number): string {
  if (typeof key === "number") return `${path}[${String(key)}]`;
  if (!IDENTIFIER.test(key)) return `${path}[${JSON.stringify(key)}]`;
  return path === "" ? key : `${path}.${key}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function walk(path: string, recorded: unknown, rerun: unknown, found: RunDifference[]): void {
  if (Array.isArray(recorded) && Array.isArray(rerun)) {
    const length = Math.max(recorded.length, rerun.length);
    for (let index = 0; index < length; index++) {
      walk(child(path, index), recorded[index], rerun[index], found);
    }
    return;
  }
  if (isRecord(recorded) && isRecord(rerun)) {
    const keys = [...new Set([...Object.keys(recorded), ...Object.keys(rerun)])];
    for (const key of keys) walk(child(path, key), recorded[key], rerun[key], found);
    return;
  }
  if (!Object.is(recorded, rerun)) found.push({ path, recorded, rerun });
}

/**
 * Every leaf where two outcomes differ, compared exactly (no tolerance), in
 * the order status, summary, output, error, Dataset fingerprint, files and
 * the Run's own files. Both are compared as JSON, the form
 * a Run is stored in.
 */
export function compareOutcomes(
  recorded: ComparableOutcome,
  rerun: ComparableOutcome,
): RunDifference[] {
  const asJson = (outcome: ComparableOutcome): unknown =>
    JSON.parse(
      JSON.stringify({
        status: outcome.status,
        summary: outcome.summary,
        output: outcome.output,
        error: outcome.error,
        datasetFingerprint: outcome.datasetFingerprint,
        files: outcome.files,
        runFiles: outcome.runFiles,
      }),
    );
  const found: RunDifference[] = [];
  walk("", asJson(recorded), asJson(rerun), found);
  return found;
}
