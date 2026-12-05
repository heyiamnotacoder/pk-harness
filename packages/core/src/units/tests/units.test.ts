import { describe, expect, test } from "vitest";
import { multiplyUnits, parseUnit, pkParameterUnits, UnitError } from "../index.ts";

describe("parseUnit", () => {
  test.each([
    ["h", "h", "time"],
    ["hr", "h", "time"],
    ["hours", "h", "time"],
    ["min", "min", "time"],
    ["mg", "mg", "mass"],
    ["µg", "ug", "mass"],
    ["mcg", "ug", "mass"],
    ["mmol", "mmol", "amount"],
    ["mg/L", "mg/L", "concentration"],
    ["ng/mL", "ng/mL", "concentration"],
    ["umol/L", "umol/L", "concentration"],
    ["kg", "kg", "mass"],
    ["years", "y", "time"],
    ["mL/min", "mL/min", "flow"],
    ["1", "1", "dimensionless"],
    ["1/h", "1/h", "1/time"],
    ["1/hr", "1/h", "1/time"],
    ["mg/h", "mg/h", "mass/time"],
    ["umol/min", "umol/min", "amount/time"],
  ])("reads %s as %s (%s)", (text, symbol, dimension) => {
    expect(parseUnit(text)).toEqual({ symbol, dimension });
  });

  test("rejects an unknown unit and lists what is accepted", () => {
    expect(() => parseUnit("furlongs")).toThrow(UnitError);
    expect(() => parseUnit("furlongs")).toThrow(/Unrecognised unit "furlongs".*mg\/L/s);
  });

  test("rejects a unit of the wrong kind for its column", () => {
    expect(() => parseUnit("mg", { expect: ["concentration"] })).toThrow(
      /"mg" is a mass unit; expected a concentration unit such as .*ng\/mL/,
    );
    expect(parseUnit("ug", { expect: ["mass", "amount"] })).toEqual({
      symbol: "ug",
      dimension: "mass",
    });
  });

  test("accepts rate constants and dose rates only where they are expected", () => {
    expect(parseUnit("1/d", { expect: ["1/time"] })).toEqual({
      symbol: "1/d",
      dimension: "1/time",
    });
    expect(() => parseUnit("L/h", { expect: ["1/time"] })).toThrow(
      /"L\/h" is a flow unit; expected a rate constant unit such as 1\/h/,
    );
    expect(() => parseUnit("1/L")).toThrow(/Unrecognised unit "1\/L"/);
    expect(() => parseUnit("mg/L", { expect: ["mass/time", "amount/time"] })).toThrow(
      /expected a dose rate unit such as mg\/h.*or a molar dose rate unit/,
    );
  });

  test("rejects an empty unit", () => {
    expect(() => parseUnit("  ")).toThrow(/empty/);
  });
});

describe("multiplyUnits", () => {
  test("a concentration times a time is an exposure (AUC) unit", () => {
    expect(multiplyUnits(parseUnit("h"), parseUnit("mg/L"))).toEqual({
      symbol: "h*mg/L",
      dimension: "time*concentration",
    });
  });
});

describe("pkParameterUnits", () => {
  const units = (time: string, concentration: string, dose: string) =>
    pkParameterUnits({
      time: parseUnit(time),
      concentration: parseUnit(concentration),
      dose: parseUnit(dose),
    });

  test("derives exposure, rate, clearance and volume units", () => {
    const derived = units("h", "mg/L", "mg");
    expect(derived.auc).toEqual({ symbol: "h*mg/L", dimension: "time*concentration" });
    expect(derived.rateConstant).toEqual({ symbol: "1/h", dimension: "1/time" });
    expect(derived.clearance).toEqual({ symbol: "L/h", dimension: "flow" });
    expect(derived.volume).toEqual({ symbol: "L", dimension: "volume" });
    expect(derived.doseBasis).toEqual({ symbol: "mg", dimension: "mass" });
  });

  test("expresses the dose in the concentration's mass or amount unit", () => {
    const derived = units("min", "ng/mL", "mg");
    expect(derived.doseBasis.symbol).toBe("ng");
    expect(derived.clearance.symbol).toBe("mL/min");
    expect(derived.volume.symbol).toBe("mL");
    expect(units("h", "umol/L", "mmol").doseBasis.symbol).toBe("umol");
  });

  test("refuses a dose in mass with a molar concentration, which needs a molecular weight", () => {
    expect(() => units("h", "umol/L", "mg")).toThrow(UnitError);
    expect(() => units("h", "umol/L", "mg")).toThrow(/molar.*mass|mass.*molar/);
  });
});
