/**
 * Regimens' quantities and Exposure Targets as R takes them (simulate.R):
 * units in canonical symbols, a target's window spelled out and AUC units
 * split. Shared by the Tools that judge exposure against targets.
 */
import {
  parseAucUnit,
  targetExposure,
  type ExposureTarget,
  type Quantity,
} from "../../regimen/index.ts";
import { parseUnit } from "../../units/index.ts";

const canonical = (unit: string) =>
  parseUnit(unit, { expect: ["mass", "amount", "time", "concentration"] }).symbol;

/** A dose, time or concentration with its unit in its canonical symbol. */
export const inCanonical = (q: Quantity): Quantity => ({ value: q.value, unit: canonical(q.unit) });

/** A target as R takes it: canonical units, the window spelled out, AUC units split. */
export function engineTarget(target: ExposureTarget) {
  const window =
    target.window === undefined || typeof target.window === "string"
      ? { kind: target.window ?? "last-interval" }
      : { kind: "range", from: inCanonical(target.window.from), to: inCanonical(target.window.to) };
  const base = {
    name: target.name,
    metric: target.metric,
    window,
    unboundFraction: target.unboundFraction ?? 1,
    exposureUnit: targetExposure(target)?.scale ?? null,
  };
  switch (target.metric) {
    case "auc": {
      const bound = (q: Quantity | undefined) => {
        if (q === undefined) return null;
        const unit = parseAucUnit(q.unit);
        return { value: q.value, concentration: unit.concentration.symbol, time: unit.time.symbol };
      };
      return { ...base, minimum: bound(target.minimum), maximum: bound(target.maximum) };
    }
    case "cmax":
    case "cmin":
      return {
        ...base,
        minimum: target.minimum === undefined ? null : inCanonical(target.minimum),
        maximum: target.maximum === undefined ? null : inCanonical(target.maximum),
      };
    case "time-above":
      return {
        ...base,
        concentration: inCanonical(target.concentration),
        minimumPercent: target.minimumPercent,
      };
    case "time-above-mic":
      return { ...base, mics: target.mics.map(inCanonical), minimumPercent: target.minimumPercent };
    default:
      return { ...base, mics: target.mics.map(inCanonical), minimumRatio: target.minimumRatio };
  }
}
