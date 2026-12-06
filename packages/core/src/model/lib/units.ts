/**
 * The units a Model is fitted in: TIME's unit, DV's mass or molar unit for
 * amounts and DV's volume unit for volumes, so that a concentration is an
 * amount over a volume with no scale factor. R converts initial values to
 * these units and estimates back from them (numbers are converted in R only).
 */
import type { PkParameterUnits } from "../../units/index.ts";
import type { ModelParameter } from "./specification.ts";

/** Each parameter's unit in the Model, from the Dataset's derived units. */
export function modelUnits(units: PkParameterUnits): Record<ModelParameter, string> {
  const flow = units.clearance.symbol;
  const volume = units.volume.symbol;
  const time = units.time.symbol;
  return {
    CL: flow,
    VMAX: `${units.doseBasis.symbol}/${time}`,
    KM: units.concentration.symbol,
    VC: volume,
    Q: flow,
    VP: volume,
    Q2: flow,
    VP2: volume,
    KA: units.rateConstant.symbol,
    D1: time,
    TLAG: time,
  };
}
