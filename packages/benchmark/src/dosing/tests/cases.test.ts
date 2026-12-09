// The validation case file: every problem is listed at once, and the cross
// references a check relies on (its source, its tolerance, a range's limits
// and relative tolerance) are checked before any Run.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { DosingCasesError, loadDosingCases } from "../index.ts";

async function caseFile(content: unknown): Promise<string> {
  const file = join(await mkdtemp(join(tmpdir(), "pkh-dosing-cases-")), "cases.json");
  await writeFile(file, JSON.stringify(content));
  return file;
}

const origin = { source: "paper", location: "Discussion" };
const mg = (value: number) => ({ value, unit: "mg" });
const h = (value: number) => ({ value, unit: "h" });

const validCase = (overrides: object = {}) => ({
  id: "paper-typical",
  description: "A case.",
  input: { drug: "vancomycin", models: ["paper-2005"], patient: { inputs: {} } },
  checks: [
    { kind: "range", interval: h(8), from: mg(780), to: mg(1170), tolerance: "rounded", ...origin },
    { kind: "status", interval: h(8), dose: mg(1000), expected: "in-range", ...origin },
  ],
  ...overrides,
});

const validSet = (overrides: object = {}) => ({
  version: "1.0.0",
  sources: { paper: { citation: "A paper.", url: "https://example.org/paper" } },
  tolerances: {
    rounded: { relative: 0.02, reason: "Why." },
    figure: { absolute: 1, reason: "Why." },
  },
  cases: [validCase()],
  ...overrides,
});

test("a valid file loads, keeping the Tool's input for the Tool to check", async () => {
  const set = await loadDosingCases(await caseFile(validSet()));
  expect(set.version).toBe("1.0.0");
  expect(set.cases.map((c) => c.id)).toEqual(["paper-typical"]);
  expect(set.cases[0]?.input).toMatchObject({ patient: { inputs: {} } });
});

test("every broken reference is listed, not only the first", async () => {
  const file = await caseFile(
    validSet({
      version: "1",
      cases: [
        validCase({
          checks: [
            {
              kind: "status",
              interval: h(8),
              dose: mg(1000),
              expected: "in-range",
              source: "nowhere",
              location: "x",
            },
            { kind: "range", interval: h(8), tolerance: "figure", ...origin },
            {
              kind: "exposure",
              interval: h(8),
              dose: mg(1000),
              target: "auc24",
              expected: { value: 500, unit: "h*mg/L" },
              tolerance: "unknown",
              ...origin,
            },
          ],
        }),
        validCase(),
      ],
    }),
  );
  const error = await loadDosingCases(file).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(DosingCasesError);
  expect((error as DosingCasesError).problems).toEqual([
    "version: Use a version such as 1.0.0.",
    'paper-typical, check 1: unknown source "nowhere".',
    "paper-typical, check 2: give the range's from, its to, or both.",
    'paper-typical, check 2: a range\'s tolerance "figure" must be relative.',
    'paper-typical, check 3: unknown tolerance "unknown".',
    'The case "paper-typical" is listed twice.',
  ]);
});
