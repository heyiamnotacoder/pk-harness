// Scoring one repetition against its task: which expected calls the Agent
// made, in order, and whether the Tools' Runs hold the expected results.
import type { ResultCheck } from "../../results/index.ts";
import { valueAt, type ExpectedCall, type ExpectedResult } from "../../tasks/index.ts";

/** The expected calls the Agent did not make, matching by name in order; other calls may come between. */
export function missingCalls(
  expected: readonly ExpectedCall[],
  made: readonly { readonly name: string }[],
): string[] {
  const missing: string[] = [];
  let next = 0;
  for (const { name } of expected) {
    const found = made.findIndex((call, index) => index >= next && call.name === name);
    if (found === -1) missing.push(name);
    else next = found + 1;
  }
  return missing;
}

/**
 * Each expected result checked against the output of the last succeeded Run
 * of its Tool (`outputs`, by Tool name). A number passes within its relative
 * tolerance (absolute when the expected value is 0); text must be equal.
 */
export function checkResults(
  expected: readonly ExpectedResult[],
  outputs: ReadonlyMap<string, unknown>,
): ResultCheck[] {
  return expected.map((result) => {
    const value = outputs.has(result.tool)
      ? valueAt(outputs.get(result.tool), result.path)
      : undefined;
    const actual =
      typeof value === "number" || typeof value === "string" || typeof value === "boolean"
        ? value
        : null;
    return {
      name: result.name,
      tool: result.tool,
      path: result.path,
      expected: result.value,
      relativeTolerance: result.relativeTolerance,
      actual,
      passed: matches(actual, result.value, result.relativeTolerance),
    };
  });
}

function matches(
  actual: ResultCheck["actual"],
  expected: number | string,
  tolerance: number,
): boolean {
  if (typeof expected === "string") return actual === expected;
  if (typeof actual !== "number") return false;
  const scale = expected === 0 ? 1 : Math.abs(expected);
  return Math.abs(actual - expected) <= tolerance * scale;
}
