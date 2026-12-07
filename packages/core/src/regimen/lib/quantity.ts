/**
 * Quantities a Regimen Simulation is described with: a value and the unit it
 * is written in, checked for its dimension here and converted in R. AUC units
 * are written as a concentration times a time ("mg*h/L", "mg/L*h", "h*mg/L",
 * with *, · or × between them).
 */
import { z } from "zod";
import { parseUnit, UnitError, type Unit, type WrittenDimension } from "../../units/index.ts";

/** A value with the unit it is written in. */
export interface Quantity {
  readonly value: number;
  readonly unit: string;
}

/** An AUC unit split into its concentration and time units. */
export interface AucUnit {
  readonly concentration: Unit;
  readonly time: Unit;
}

const AUC_EXAMPLES = "mg*h/L or ug*h/mL";

function tryParse(text: string, dimension: WrittenDimension): Unit | null {
  try {
    return parseUnit(text, { expect: [dimension] });
  } catch (error) {
    if (error instanceof UnitError) return null;
    throw error;
  }
}

/**
 * Parse an AUC unit, a concentration times a time, into its two parts.
 * Throws UnitError when the text is not one.
 */
export function parseAucUnit(text: string): AucUnit {
  const written = text.trim().replace(/\s*[·⋅×*]\s*/g, "*");
  const factors = written.split("*");
  const candidates: [string, string][] = [];
  if (factors.length === 2) {
    const [first = "", second = ""] = factors;
    candidates.push([first, second], [second, first]);
    // "mg*h/L": the mass before the *, the time and the volume after it.
    const divided = /^([^/]+)\/([^/]+)$/.exec(second);
    if (divided?.[1] !== undefined && divided[2] !== undefined) {
      candidates.push([`${first}/${divided[2]}`, divided[1]]);
    }
  }
  for (const [concentration, time] of candidates) {
    const c = tryParse(concentration, "concentration");
    const t = tryParse(time, "time");
    if (c !== null && t !== null) return { concentration: c, time: t };
  }
  throw new UnitError(
    `"${text.trim()}" is not an AUC unit: write a concentration times a time, such as ${AUC_EXAMPLES}.`,
  );
}

type Issues = z.core.$RefinementCtx;

function addUnitIssue(ctx: Issues, check: () => unknown): void {
  try {
    check();
  } catch (error) {
    if (!(error instanceof UnitError)) throw error;
    ctx.addIssue({ code: "custom", path: ["unit"], message: error.message });
  }
}

const value = (minimum: "positive" | "nonnegative") =>
  minimum === "positive" ? z.number().positive() : z.number().nonnegative();

/** A quantity whose unit must have one of these dimensions. */
export function quantity(
  dimensions: readonly WrittenDimension[],
  description: string,
  minimum: "positive" | "nonnegative" = "positive",
) {
  return z
    .object({
      value: value(minimum),
      unit: z.string().min(1).describe(description),
    })
    .strict()
    .superRefine((q, ctx) => {
      addUnitIssue(ctx, () => parseUnit(q.unit, { expect: dimensions }));
    });
}

/** An AUC: a concentration times a time. */
export const aucQuantity = z
  .object({
    value: z.number().positive(),
    unit: z.string().min(1).describe(`A concentration times a time, such as ${AUC_EXAMPLES}.`),
  })
  .strict()
  .superRefine((q, ctx) => {
    addUnitIssue(ctx, () => parseAucUnit(q.unit));
  });

export const amount = quantity(["mass", "amount"], "A mass or molar unit, such as mg or umol.");
export const duration = quantity(["time"], "A time unit, such as h, min or d.");
export const timePoint = quantity(["time"], "A time unit, such as h, min or d.", "nonnegative");
export const concentration = quantity(["concentration"], "A concentration unit, such as mg/L.");
