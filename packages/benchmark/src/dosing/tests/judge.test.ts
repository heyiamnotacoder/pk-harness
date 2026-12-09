// Judging a case's checks against the individualize-dose output: an exposure
// is read from the dose it names, a dose is placed against the Dosing Range
// (or the nearest doses when it is empty), and a range holds every grid dose
// clearly inside the paper's limits and none clearly outside; what cannot be
// read is reported as not within, never passed.
import { expect, test } from "vitest";
import {
  agrees,
  judgeCase,
  type DoseGrid,
  type DosingCase,
  type DosingCheck,
  type DosingResult,
} from "../index.ts";

const mg = (value: number) => ({ value, unit: "mg" });
const h = (value: number) => ({ value, unit: "h" });

/** A dose with its AUC, judged against 400–600 mg·h/L. */
const dose = (value: number, auc: number) => ({
  dose: mg(value),
  exposure: [
    {
      target: "auc24",
      value: auc,
      unit: "mg*h/L",
      status: auc < 400 ? ("below" as const) : auc > 600 ? ("above" as const) : ("met" as const),
    },
  ],
});

// CL 5 L/h: AUC24 of a dose every 12 h is 2 × dose / 5.
const result: DosingResult = {
  intervals: [
    { interval: h(12), range: [dose(1000, 400), dose(1250, 500), dose(1500, 600)], nearest: null },
    { interval: h(24), range: [], nearest: { below: dose(1500, 300), above: null } },
  ],
};

const grid: DoseGrid = { minimum: mg(500), maximum: mg(3000), step: mg(250) };

const tolerances = {
  "two-percent": { relative: 0.02, reason: "r" },
  "one-mg-per-l": { absolute: 1, reason: "r" },
};

function judge(...checks: DosingCheck[]) {
  const c: DosingCase = {
    id: "case",
    description: "",
    input: { drug: "vancomycin", models: ["paper-2005"] },
    checks,
  };
  return judgeCase(c, tolerances, result, grid);
}

const origin = { source: "paper", location: "Discussion" };

test("an exposure is read from the dose it names and judged by its tolerance", () => {
  const [close, far, absolute] = judge(
    {
      kind: "exposure",
      interval: h(12),
      dose: mg(1250),
      target: "auc24",
      value: 495,
      tolerance: "two-percent",
      ...origin,
    },
    {
      kind: "exposure",
      interval: h(12),
      dose: mg(1250),
      target: "auc24",
      value: 480,
      tolerance: "two-percent",
      ...origin,
    },
    {
      kind: "exposure",
      interval: h(24),
      dose: mg(1500),
      target: "auc24",
      value: 300.5,
      tolerance: "one-mg-per-l",
      ...origin,
    },
  );
  expect(close).toMatchObject({
    check: "auc24 of 1250 mg every 12 h",
    expectedValue: 495,
    actualValue: 500,
    unit: "mg*h/L",
    measure: "relative",
    within: true,
  });
  expect(close?.difference).toBeCloseTo(5 / 495);
  expect(far).toMatchObject({ within: false });
  // A nearest dose's exposure is reported too.
  expect(absolute).toMatchObject({ measure: "absolute", difference: -0.5, within: true });
});

test("an exposure the output does not report is not within, and says why", () => {
  const [missing] = judge({
    kind: "exposure",
    interval: h(12),
    dose: mg(2000),
    target: "auc24",
    value: 800,
    tolerance: "two-percent",
    ...origin,
  });
  expect(missing).toMatchObject({ actual: null, within: false });
  expect(missing?.note).toMatch(/neither in the Dosing Range nor one of the nearest doses/);
});

test("a dose is placed in, below or above the Dosing Range, or against the nearest doses", () => {
  const statuses = judge(
    { kind: "status", interval: h(12), dose: mg(1000), expected: "in-range", ...origin },
    { kind: "status", interval: h(12), dose: mg(750), expected: "below", ...origin },
    { kind: "status", interval: h(12), dose: mg(1750), expected: "in-range", ...origin },
    { kind: "status", interval: h(24), dose: mg(1000), expected: "below", ...origin },
  );
  expect(statuses.map((s) => [s.actual, s.within])).toEqual([
    ["in the Dosing Range", true],
    ["below the Dosing Range", true],
    ["above the Dosing Range", false],
    ["below the Dosing Range", true],
  ]);
});

test("a range holds every grid dose clearly inside the limits and none clearly outside", () => {
  // 1000 mg meets 400 at the limit: with 2%, 980–1020 may be either way.
  const [exact, wide, narrow] = judge(
    {
      kind: "range",
      interval: h(12),
      from: mg(1000),
      to: mg(1500),
      tolerance: "two-percent",
      ...origin,
    },
    {
      kind: "range",
      interval: h(12),
      from: mg(900),
      to: mg(1800),
      tolerance: "two-percent",
      ...origin,
    },
    {
      kind: "range",
      interval: h(12),
      from: mg(1100),
      to: mg(1500),
      tolerance: "two-percent",
      ...origin,
    },
  );
  expect(exact).toMatchObject({
    check: "Dosing Range every 12 h",
    expected: "from 1000 mg to 1500 mg",
    actual: "1000–1500 mg",
    rule: "Must hold 1250 mg; may also hold 1000, 1500 mg.",
    within: true,
  });
  expect(wide).toMatchObject({ within: false });
  expect(wide?.note).toMatch(/It lacks 1750 mg/);
  expect(narrow).toMatchObject({ within: false });
  expect(narrow?.note).toMatch(/It holds 1000 mg, outside the limits/);
});

test("a range without an upper limit runs to the grid's largest dose, and an empty range lacks them all", () => {
  const [open] = judge({
    kind: "range",
    interval: h(24),
    from: mg(2400),
    tolerance: "two-percent",
    ...origin,
  });
  expect(open).toMatchObject({
    actual: "none",
    within: false,
    rule: "Must hold 2500, 2750, 3000 mg; may also hold none.",
  });
});

test("a difference the case explains agrees when outside its tolerance, and is flagged once within", () => {
  const explained = "The paper's figure shows the fifth dose, not steady state.";
  const [outside, within] = judge(
    {
      kind: "exposure",
      interval: h(12),
      dose: mg(1250),
      target: "auc24",
      value: 450,
      tolerance: "two-percent",
      explained,
      ...origin,
    },
    {
      kind: "status",
      interval: h(12),
      dose: mg(1000),
      expected: "in-range",
      explained,
      ...origin,
    },
  );
  expect(outside).toMatchObject({ within: false, explained });
  expect(outside && agrees(outside)).toBe(true);
  // Within after all: the explanation is stale, so the check no longer agrees.
  expect(within).toMatchObject({ within: true, explained });
  expect(within && agrees(within)).toBe(false);
  // Nothing to judge never agrees, explained or not.
  const [unread] = judge({
    kind: "exposure",
    interval: h(12),
    dose: mg(2000),
    target: "auc24",
    value: 800,
    tolerance: "two-percent",
    explained,
    ...origin,
  });
  expect(unread && agrees(unread)).toBe(false);
});
