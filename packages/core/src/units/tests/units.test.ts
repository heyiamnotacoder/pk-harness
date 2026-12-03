import { describe, expect, test } from "vitest";
import { multiplyUnits, parseUnit, UnitError } from "../index.ts";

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
