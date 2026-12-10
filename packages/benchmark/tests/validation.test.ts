// V1-2: benchmarks/VALIDATION.md is what `pnpm benchmark:validation` writes
// from the results committed beside it, so a new results file without a
// regenerated report fails here.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { readValidationInputs, validationMarkdown } from "../src/index.ts";

const BENCHMARKS = fileURLToPath(new URL("../../../benchmarks", import.meta.url));

test("benchmarks/VALIDATION.md is up to date with the committed results (pnpm benchmark:validation)", async () => {
  const report = validationMarkdown(await readValidationInputs(BENCHMARKS));
  expect(await readFile(`${BENCHMARKS}/VALIDATION.md`, "utf8")).toBe(report);
});
