/**
 * The exposure a target is judged on: its metric's name, the unit people read
 * it in, and the units R reports it in. One place for every caller, so that
 * descriptions, R's request and the Tool's output agree.
 */
import { multiplyUnits, parseUnit } from "../../units/index.ts";
import { parseAucUnit, type Quantity } from "./quantity.ts";
import type { ExposureTarget } from "./schema.ts";

/** The metrics' names as people write them. */
export const METRIC_NAMES = { auc: "AUC", cmax: "Cmax", cmin: "Cmin" } as const;

/** The exposure metric of a target, as reported beside its PTA. */
export interface TargetExposure {
  /** AUC, Cmax, Cmin or "time above". */
  readonly metric: string;
  /** The unit people read it in: "h*mg/L" for an AUC (as NCA writes it), "%" for time above. */
  readonly unit: string;
  /** The concentration and time units R reports it in; null for a percentage. */
  readonly scale: { readonly concentration: string; readonly time: string | null } | null;
}

function concentrationExposure(
  metric: string,
  concentration: string,
  time: string | null,
): TargetExposure {
  const c = parseUnit(concentration, { expect: ["concentration"] });
  const unit =
    time === null ? c.symbol : multiplyUnits(parseUnit(time, { expect: ["time"] }), c).symbol;
  return { metric, unit, scale: { concentration: c.symbol, time } };
}

/**
 * The exposure reported for a target: in the units of its own threshold, or
 * of its first MIC (AUC in hours) for the MIC ratios. Null for time above the
 * MIC, which has one percentage per MIC and no single exposure.
 */
export function targetExposure(target: ExposureTarget): TargetExposure | null {
  switch (target.metric) {
    case "auc": {
      const bound: Quantity | undefined = target.minimum ?? target.maximum;
      if (bound === undefined) return null;
      const unit = parseAucUnit(bound.unit);
      return concentrationExposure("AUC", unit.concentration.symbol, unit.time.symbol);
    }
    case "cmax":
    case "cmin": {
      const bound = target.minimum ?? target.maximum;
      if (bound === undefined) return null;
      return concentrationExposure(METRIC_NAMES[target.metric], bound.unit, null);
    }
    case "time-above":
      return { metric: "time above", unit: "%", scale: null };
    case "time-above-mic":
      return null;
    default: {
      const mic = target.mics[0];
      if (mic === undefined) return null;
      const metric =
        target.metric === "auc-mic" ? "auc" : target.metric === "cmax-mic" ? "cmax" : "cmin";
      return concentrationExposure(METRIC_NAMES[metric], mic.unit, metric === "auc" ? "h" : null);
    }
  }
}
