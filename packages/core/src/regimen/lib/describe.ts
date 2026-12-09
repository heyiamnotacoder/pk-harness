/**
 * Regimens and Exposure Targets in words, for Run summaries, the Agent and
 * reports. The numbers in them are the user's own input, as written.
 */
import { METRIC_NAMES } from "./exposure.ts";
import type { Quantity } from "./quantity.ts";
import type { ExposureTarget, Regimen, TargetWindow } from "./schema.ts";

/** "1000 mg". */
export const describeQuantity = (q: Quantity) => `${String(q.value)} ${q.unit}`;
const show = describeQuantity;

/** "1000 mg every 12 h as 1 h infusions, first dose 2000 mg, 6 doses". */
export function describeRegimen(
  regimen: Pick<Regimen, "dose" | "interval" | "infusionDuration" | "loadingDose" | "doses">,
): string {
  const infusions =
    regimen.infusionDuration === undefined ? "" : ` as ${show(regimen.infusionDuration)} infusions`;
  const parts = [`${show(regimen.dose)} every ${show(regimen.interval)}${infusions}`];
  if (regimen.loadingDose !== undefined) parts.push(`first dose ${show(regimen.loadingDose)}`);
  if (regimen.doses !== undefined) {
    parts.push(regimen.doses === 1 ? "1 dose" : `${String(regimen.doses)} doses`);
  }
  return parts.join(", ");
}

function describeWindow(window: TargetWindow | undefined): string {
  if (window === undefined || window === "last-interval") return "over the last dosing interval";
  if (window === "last-24h") return "over the last 24 hours";
  return `from ${show(window.from)} to ${show(window.to)}`;
}

function rangeOf(minimum: Quantity | undefined, maximum: Quantity | undefined): string {
  if (minimum !== undefined && maximum !== undefined) {
    return `between ${show(minimum)} and ${show(maximum)}`;
  }
  if (minimum !== undefined) return `at least ${show(minimum)}`;
  return maximum === undefined ? "" : `at most ${show(maximum)}`;
}

/** "AUC over the last 24 hours between 400 mg*h/L and 600 mg*h/L". */
export function describeTarget(target: ExposureTarget): string {
  const window = describeWindow(target.window);
  const unbound =
    target.unboundFraction === undefined
      ? ""
      : `, unbound fraction ${String(target.unboundFraction)}`;
  let text: string;
  switch (target.metric) {
    case "auc":
    case "cmax":
    case "cmin":
      text = `${METRIC_NAMES[target.metric]} ${window} ${rangeOf(target.minimum, target.maximum)}`;
      break;
    case "time-above":
      text = `concentration above ${show(target.concentration)} for at least ${String(target.minimumPercent)}% of the time ${window}`;
      break;
    case "time-above-mic":
      text = `concentration above the MIC for at least ${String(target.minimumPercent)}% of the time ${window}`;
      break;
    default: {
      const metric =
        target.metric === "auc-mic"
          ? "AUC"
          : METRIC_NAMES[target.metric === "cmax-mic" ? "cmax" : "cmin"];
      const unit = target.metric === "auc-mic" ? " h" : "";
      text = `${metric}/MIC ${window} at least ${String(target.minimumRatio)}${unit}`;
    }
  }
  return `${text}${unbound}`;
}
