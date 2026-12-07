// The validation case file: every problem is listed at once, and the cross
// references a case relies on (sources, tolerances, standard errors, the
// Dataset file) are checked before any fit runs.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { loadValidationCases, ValidationCasesError } from "../index.ts";

async function caseFile(content: unknown): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "pkh-poppk-cases-"));
  await writeFile(join(folder, "data.csv"), "ID,TIME,DV\n");
  const file = join(folder, "cases.json");
  await writeFile(file, JSON.stringify(content));
  return file;
}

const reference = (overrides: object = {}) => ({
  quantity: { kind: "typical", parameter: "CL", unit: "L/h" },
  value: 1.5,
  se: 0.2,
  source: "paper",
  tolerance: "published-se",
  ...overrides,
});

const validCase = (overrides: object = {}) => ({
  id: "theophylline-focei",
  description: "A case.",
  dataset: { file: "data.csv", origin: "public", units: { TIME: "h" }, route: "extravascular" },
  fit: { model: {}, estimation: "focei" },
  references: [reference()],
  ...overrides,
});

const validSet = (overrides: object = {}) => ({
  version: "1.0.0",
  sources: { paper: { citation: "A paper.", where: "Table 1." } },
  tolerances: {
    "published-se": { standardErrors: 1, reason: "Why." },
    "truth-estimate-se": { estimateStandardErrors: 3, reason: "Why." },
    relative: { relative: 0.05, reason: "Why." },
  },
  cases: [validCase()],
  ...overrides,
});

test("a valid file loads, with each Dataset file resolved next to it", async () => {
  const file = await caseFile(validSet());
  const set = await loadValidationCases(file);
  expect(set.version).toBe("1.0.0");
  expect(set.cases.map((c) => c.id)).toEqual(["theophylline-focei"]);
  expect(set.cases[0]?.dataset.file).toBe(join(file, "..", "data.csv"));
  // Defaults are filled in.
  const covariate = await loadValidationCases(
    await caseFile(
      validSet({
        cases: [
          validCase({
            references: [
              reference({ quantity: { kind: "covariate", parameter: "CL", column: "WT" } }),
            ],
          }),
        ],
      }),
    ),
  );
  expect(covariate.cases[0]?.references[0]?.quantity).toEqual({
    kind: "covariate",
    parameter: "CL",
    column: "WT",
    as: "theta",
  });
});

test("every broken cross reference is listed, not only the first", async () => {
  const file = await caseFile(
    validSet({
      cases: [
        validCase({
          dataset: { file: "missing.csv", origin: "public", units: {} },
          references: [
            reference({ source: "nowhere" }),
            reference({ tolerance: "made-up" }),
            reference({ se: undefined }),
            reference({
              quantity: { kind: "variance", parameter: "CL" },
              tolerance: "truth-estimate-se",
            }),
            reference({
              quantity: { kind: "residual", part: "proportional", as: "variance" },
              tolerance: "truth-estimate-se",
            }),
          ],
        }),
        validCase(),
      ],
    }),
  );
  const error = await loadValidationCases(file).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ValidationCasesError);
  const problems = (error as ValidationCasesError).problems;
  expect(problems).toEqual([
    expect.stringContaining("missing.csv does not exist"),
    expect.stringContaining('unknown source "nowhere"'),
    expect.stringContaining('unknown tolerance "made-up"'),
    expect.stringContaining("needs the reference's standard error"),
    expect.stringContaining("no standard error for a variance of random effects"),
    expect.stringContaining("no standard error for a residual variance"),
    'The case "theophylline-focei" is listed twice.',
  ]);
});

test("schema problems name where they are", async () => {
  const file = await caseFile(
    validSet({ version: "one", cases: [validCase({ id: "Not Kebab", references: [] })] }),
  );
  const error = await loadValidationCases(file).catch((e: unknown) => e);
  expect((error as ValidationCasesError).problems).toEqual([
    expect.stringMatching(/^version: /),
    expect.stringMatching(/^cases\.0\.id: /),
    expect.stringMatching(/^cases\.0\.references: /),
  ]);
});

test("a tolerance must say why", async () => {
  const file = await caseFile(validSet({ tolerances: { "published-se": { standardErrors: 1 } } }));
  const error = await loadValidationCases(file).catch((e: unknown) => e);
  expect((error as ValidationCasesError).problems[0]).toMatch(/^tolerances\.published-se/);
});
