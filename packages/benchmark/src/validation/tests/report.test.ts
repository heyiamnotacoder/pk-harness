import { expect, test } from "vitest";
import { validationMarkdown } from "../index.ts";

test("an arm with no results yet is said so, in the overview and in its section", () => {
  const report = validationMarkdown({
    nca: null,
    popPk: null,
    agent: [],
    dosing: null,
    responseTime: null,
  });
  expect(report).toMatch(/^# Validation report\n/);
  expect(report.match(/\| No results yet \|/g)).toHaveLength(5);
  for (const heading of [
    "## Arm 1: NCA",
    "## Arm 2: Population PK",
    "## Arm 3: Agent reliability",
    "## Arm 4: Dosing Ranges",
    "## Response time",
  ]) {
    expect(report).toContain(`${heading}\n`);
  }
});
