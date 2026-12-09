/**
 * Whether several Published Models' Dosing Ranges agree (M5-4, D40): per
 * interval, the doses in every Model's range, or the disagreement in words.
 * It compares the doses R judged and computes no new number (ADR-0001).
 */
import { z } from "zod";
import { describeQuantity, type Quantity } from "../../regimen/index.ts";

/** One Model's Dosing Range for one interval: its doses, lowest first. */
export interface ModelRange {
  readonly model: string;
  readonly doses: readonly Quantity[];
}

/** Some dose is in every range; or not; or no Model finds a range. */
export const agreementStatus = z.enum(["agree", "disagree", "no-range"]);

export interface Agreement {
  readonly status: z.output<typeof agreementStatus>;
  /** The doses in every Model's range. */
  readonly shared: Quantity[];
  readonly description: string;
}

const same = (a: Quantity, b: Quantity) => a.value === b.value && a.unit === b.unit;

/** Doses in words: the lowest and the highest, or "none". */
export function dosesText(doses: readonly Quantity[]): string {
  const first = doses[0];
  const last = doses.at(-1);
  if (first === undefined || last === undefined) return "none";
  return first === last
    ? describeQuantity(first)
    : `${String(first.value)}–${describeQuantity(last)}`;
}

const rangeWords = (range: ModelRange) =>
  range.doses.length === 0
    ? `${range.model} finds no dose`
    : `${range.model} ${dosesText(range.doses)}`;

/**
 * The Models agree when some dose is in every range; they disagree when one
 * finds a range and another none, or the ranges share no dose. The doses are
 * on one drug's grid, so equal doses have equal values and units.
 */
export function agreementOf(ranges: readonly ModelRange[]): Agreement {
  const each = ranges.map(rangeWords).join("; ");
  if (ranges.every((r) => r.doses.length === 0)) {
    return { status: "no-range", shared: [], description: `No Model finds a dose: ${each}.` };
  }
  const [first, ...rest] = ranges;
  const shared = (first?.doses ?? []).filter((d) =>
    rest.every((r) => r.doses.some((o) => same(o, d))),
  );
  if (shared.length > 0) {
    return {
      status: "agree",
      shared,
      description: `The Models agree on ${shared.map(describeQuantity).join(", ")}: ${each}.`,
    };
  }
  const reason = ranges.some((r) => r.doses.length === 0)
    ? "some Models find a range and others none"
    : "their ranges share no dose";
  return {
    status: "disagree",
    shared: [],
    description: `The Models disagree, ${reason}: ${each}.`,
  };
}
