// The units a Model is fitted in, from the Dataset's: what R converts initial
// values to and estimates from.
import { expect, test } from "vitest";
import { parseUnit, pkParameterUnits } from "../../units/index.ts";
import { modelUnits } from "../index.ts";

test("a Model is fitted in the Dataset's time, amount and volume units", () => {
  const units = pkParameterUnits({
    time: parseUnit("h"),
    concentration: parseUnit("ng/mL"),
    dose: parseUnit("mg"),
  });
  expect(modelUnits(units)).toEqual({
    CL: "mL/h",
    VMAX: "ng/h",
    KM: "ng/mL",
    VC: "mL",
    Q: "mL/h",
    VP: "mL",
    Q2: "mL/h",
    VP2: "mL",
    KA: "1/h",
    D1: "h",
    TLAG: "h",
  });
});
