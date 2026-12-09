// A case's checks judged against the individualize-dose output: an exposure
// read from the dose it names, a dose placed in, below or above the Dosing
// Range, and a Dosing Range set against the limits the paper's numbers imply
// on the drug's dose grid. Placing doses and measuring differences is
// benchmark bookkeeping; every exposure and judgement comes from the Tool.
import type { DosingCase, DosingCheck, DosingCases, DosingQuantity } from "./cases.ts";

/** What the judgement reads of one Published Model's result; IndividualizeDoseOutput's models have this shape. */
export interface DosingResult {
  readonly intervals: readonly {
    readonly interval: DosingQuantity;
    readonly range: readonly ReportedDose[];
    readonly nearest: {
      readonly below: ReportedDose | null;
      readonly above: ReportedDose | null;
    } | null;
  }[];
}

interface ReportedDose {
  readonly dose: DosingQuantity;
  readonly exposure: readonly {
    readonly target: string;
    readonly value: number | null;
    readonly unit: string | null;
    readonly status: "met" | "below" | "above";
  }[];
}

/** The drug's dose grid: every dose from the minimum to the maximum in steps. */
export interface DoseGrid {
  readonly minimum: DosingQuantity;
  readonly maximum: DosingQuantity;
  readonly step: DosingQuantity;
}

export const MEASURES = ["relative", "absolute"] as const;
export type Measure = (typeof MEASURES)[number];

/** One check against the Tool's output. */
export interface Comparison {
  readonly kind: DosingCheck["kind"];
  /** The check in words, such as "auc24 of 1000 mg every 8 h". */
  readonly check: string;
  /** What the paper implies, in words. */
  readonly expected: string;
  /** What pk-harness gave, in words; null when it gave nothing to judge. */
  readonly actual: string | null;
  /** For an exposure: the paper's value and pk-harness's, in `unit`. */
  readonly expectedValue: number | null;
  readonly actualValue: number | null;
  readonly unit: string | null;
  /** The tolerance's name in the case file; null for a status. */
  readonly tolerance: string | null;
  readonly measure: Measure | null;
  /** actual − expected, relative to expected for a relative tolerance. */
  readonly difference: number | null;
  readonly allowed: number | null;
  /** For a range: which grid doses it must hold and may hold. */
  readonly rule: string | null;
  readonly within: boolean;
  /** Why pk-harness is expected to differ from the paper here; null when it is not. */
  readonly explained: string | null;
  readonly source: string;
  readonly location: string;
  /** How the expected value follows from the paper, or why nothing could be judged. */
  readonly note: string | null;
}

export function judgeCase(
  c: DosingCase,
  tolerances: DosingCases["tolerances"],
  result: DosingResult,
  grid: DoseGrid,
): Comparison[] {
  return c.checks.map((check) => judge(check, tolerances, result, grid));
}

const same = (a: DosingQuantity, b: DosingQuantity) =>
  a.unit === b.unit && Math.abs(a.value - b.value) <= 1e-9 * Math.max(1, Math.abs(b.value));

const show = (q: DosingQuantity) => `${String(q.value)} ${q.unit}`;

const every = (interval: DosingQuantity) => `every ${show(interval)}`;

function judge(
  check: DosingCheck,
  tolerances: DosingCases["tolerances"],
  result: DosingResult,
  grid: DoseGrid,
): Comparison {
  const base = {
    kind: check.kind,
    source: check.source,
    location: check.location,
    note: check.note ?? null,
    explained: check.explained ?? null,
    expectedValue: null,
    actualValue: null,
    unit: null,
    tolerance: null,
    measure: null,
    difference: null,
    allowed: null,
    rule: null,
  };
  const interval = result.intervals.find((i) => same(i.interval, check.interval));
  const unjudged = (check: string, expected: string, why: string): Comparison => ({
    ...base,
    check,
    expected,
    actual: null,
    within: false,
    note: [base.note, why].filter((n) => n !== null).join(" "),
  });

  switch (check.kind) {
    case "exposure": {
      const label = `${check.target} of ${show(check.dose)} ${every(check.interval)}`;
      const tolerance = tolerances[check.tolerance];
      if (tolerance === undefined)
        return unjudged(label, String(check.value), "Unknown tolerance.");
      const expected = { expectedValue: check.value, tolerance: check.tolerance };
      if (interval === undefined)
        return {
          ...unjudged(label, String(check.value), "The output has no such interval."),
          ...expected,
        };
      const reported = [...interval.range, interval.nearest?.below, interval.nearest?.above].find(
        (d) => d != null && same(d.dose, check.dose),
      );
      const exposure = reported?.exposure.find((e) => e.target === check.target);
      if (exposure?.value == null) {
        const why =
          reported === undefined
            ? "The dose is neither in the Dosing Range nor one of the nearest doses, so its exposure is not reported."
            : `The output gives no exposure for the target ${check.target}.`;
        return { ...unjudged(label, String(check.value), why), ...expected };
      }
      const unit = exposure.unit;
      const measure: Measure = "relative" in tolerance ? "relative" : "absolute";
      const allowed = "relative" in tolerance ? tolerance.relative : tolerance.absolute;
      const difference =
        measure === "relative"
          ? (exposure.value - check.value) / check.value
          : exposure.value - check.value;
      const withUnit = (x: number) => (unit === null ? String(x) : `${String(x)} ${unit}`);
      return {
        ...base,
        check: label,
        expected: withUnit(check.value),
        actual: withUnit(Number(exposure.value.toPrecision(4))),
        expectedValue: check.value,
        actualValue: exposure.value,
        unit,
        tolerance: check.tolerance,
        measure,
        difference,
        allowed,
        within: Math.abs(difference) <= allowed,
      };
    }
    case "status": {
      const label = `${show(check.dose)} ${every(check.interval)}`;
      const expected = words(check.expected);
      if (interval === undefined)
        return unjudged(label, expected, "The output has no such interval.");
      const placed = place(check.dose, interval);
      if (placed === null)
        return unjudged(label, expected, "The output does not say where this dose lies.");
      return {
        ...base,
        check: label,
        expected,
        actual: words(placed),
        within: placed === check.expected,
      };
    }
    case "range": {
      const label = `Dosing Range ${every(check.interval)}`;
      const limits = `${check.from === undefined ? "any dose" : `from ${show(check.from)}`} ${check.to === undefined ? "up" : `to ${show(check.to)}`}`;
      const tolerance = tolerances[check.tolerance];
      if (tolerance === undefined || !("relative" in tolerance))
        return unjudged(label, limits, "A range needs a relative tolerance.");
      const units = [check.from, check.to].filter((q) => q !== undefined).map((q) => q.unit);
      if (
        units.some((u) => u !== grid.step.unit) ||
        grid.minimum.unit !== grid.step.unit ||
        grid.maximum.unit !== grid.step.unit
      )
        return unjudged(
          label,
          limits,
          `Give the limits in the dose grid's unit, ${grid.step.unit}.`,
        );
      if (interval === undefined)
        return unjudged(label, limits, "The output has no such interval.");
      const t = tolerance.relative;
      const from = check.from?.value ?? 0;
      const to = check.to?.value ?? Infinity;
      const doses = gridDoses(grid);
      const must = doses.filter((d) => d >= from * (1 + t) && d <= to * (1 - t));
      const may = doses.filter(
        (d) => d >= from * (1 - t) && d <= to * (1 + t) && !must.includes(d),
      );
      const held = interval.range
        .filter((d) => d.dose.unit === grid.step.unit)
        .map((d) => d.dose.value);
      const has = (d: number) => held.some((h) => Math.abs(h - d) <= 1e-9 * d);
      const missing = must.filter((d) => !has(d));
      const extra = held.filter((h) => !must.concat(may).some((d) => Math.abs(h - d) <= 1e-9 * d));
      const unit = grid.step.unit;
      const list = (xs: readonly number[]) =>
        xs.length === 0 ? "none" : `${xs.join(", ")} ${unit}`;
      const problems = [
        ...(missing.length > 0 ? [`It lacks ${list(missing)}.`] : []),
        ...(extra.length > 0 ? [`It holds ${list(extra)}, outside the limits.`] : []),
        ...(interval.range.length !== held.length
          ? ["Some of its doses are not in the grid's unit."]
          : []),
      ];
      return {
        ...base,
        check: label,
        expected: limits,
        actual: held.length === 0 ? "none" : rangeWords(held, unit),
        tolerance: check.tolerance,
        measure: "relative",
        allowed: t,
        rule: `Must hold ${list(must)}; may also hold ${list(may)}.`,
        within: problems.length === 0,
        note: [base.note, ...problems].filter((n) => n !== null).join(" ") || null,
      };
    }
  }
}

/**
 * Whether a check agrees with its paper: within its tolerance, or, when the
 * case explains why pk-harness differs, outside it. A check with nothing to
 * judge never agrees.
 */
export function agrees(comparison: Comparison): boolean {
  if (comparison.actual === null) return false;
  return comparison.explained === null ? comparison.within : !comparison.within;
}

/** Every dose on the grid, smallest first. */
function gridDoses(grid: DoseGrid): number[] {
  const doses: number[] = [];
  for (let k = 0; ; k += 1) {
    const dose = grid.minimum.value + k * grid.step.value;
    if (dose > grid.maximum.value * (1 + 1e-9)) return doses;
    doses.push(Number(dose.toPrecision(12)));
  }
}

/** Where a dose lies against the interval's Dosing Range, or its nearest doses when it is empty. */
function place(
  dose: DosingQuantity,
  interval: DosingResult["intervals"][number],
): "in-range" | "below" | "above" | null {
  const comparable = (d: ReportedDose | null | undefined) => d != null && d.dose.unit === dose.unit;
  const { range, nearest } = interval;
  if (range.some((d) => same(d.dose, dose))) return "in-range";
  const first = range[0];
  const last = range.at(-1);
  if (first !== undefined && last !== undefined) {
    if (!comparable(first) || !comparable(last)) return null;
    if (dose.value < first.dose.value) return "below";
    if (dose.value > last.dose.value) return "above";
    return null;
  }
  if (
    comparable(nearest?.below) &&
    nearest?.below != null &&
    dose.value <= nearest.below.dose.value
  )
    return "below";
  if (
    comparable(nearest?.above) &&
    nearest?.above != null &&
    dose.value >= nearest.above.dose.value
  )
    return "above";
  return null;
}

function words(status: "in-range" | "below" | "above"): string {
  switch (status) {
    case "in-range":
      return "in the Dosing Range";
    case "below":
      return "below the Dosing Range";
    case "above":
      return "above the Dosing Range";
  }
}

function rangeWords(doses: readonly number[], unit: string): string {
  const first = doses[0];
  const last = doses.at(-1);
  if (first === undefined || last === undefined) return "none";
  return first === last ? `${String(first)} ${unit}` : `${String(first)}–${String(last)} ${unit}`;
}
