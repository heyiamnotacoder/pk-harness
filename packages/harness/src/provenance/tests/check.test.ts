// The provenance check (D20): which numbers in an answer trace to what the
// Agent was shown. Many small cases, one rule each.
import { describe, expect, test } from "vitest";
import { checkProvenance } from "../index.ts";

/** The numbers the check looks at in `answer`, as written, and whether each traces. */
function check(answer: string, shown: readonly string[]): Record<string, boolean> {
  return Object.fromEntries(
    checkProvenance(answer, shown).numbers.map((number) => [number.text, number.traced]),
  );
}

describe("rounding to the precision written", () => {
  test.each([
    ["12.3", "12.3456", true],
    ["12.35", "12.3456", true],
    ["12.346", "12.3456", true],
    ["12.4", "12.3456", false],
    ["12.30", "12.3", true],
    ["12.31", "12.3", false],
    ["145", "145.2", true],
    ["146", "145.2", false],
    // Halfway: either way of rounding traces.
    ["2.68", "2.675", true],
    ["2.67", "2.675", true],
    ["0.000123", "0.00012345", true],
  ])("%s against %s", (written, source, traced) => {
    expect(check(`It is ${written} mg/L.`, [source])).toEqual({ [written]: traced });
  });
});

describe("significant figures", () => {
  test.each([
    // Trailing zeros of a whole number with two or more significant figures are rounding.
    ["12,000", "12345", true],
    ["12,000", "12600", false],
    ["150", "145.2", true],
    ["160", "145.2", false],
    // One significant figure is taken as exact, or 100 would trace to anything from 50 to 150.
    ["100", "104", false],
    ["100", "100", true],
  ])("%s against %s", (written, source, traced) => {
    expect(check(`It is ${written} ng.`, [source])).toEqual({ [written]: traced });
  });
});

describe("scientific notation", () => {
  test.each([
    ["1.23e-4", "0.00012345", true],
    ["1.23E-04", "0.00012345", true],
    ["1.24e-4", "0.00012345", false],
    ["1.23 × 10^-4", "0.00012345", true],
    ["1.23×10⁻⁴", "0.00012345", true],
    ["1.23 x 10^-4", "0.00012345", true],
    ["1.2e3", "1234", true],
    // A single significant figure is exact, with an exponent too.
    ["1e3", "1499", false],
    ["1e3", "1000", true],
    ["12e3", "12345", true],
    // A bare power of ten.
    ["10⁻³", "0.001", true],
    ["10^-3", "0.001", true],
    ["10⁻³", "10", false],
  ])("%s against %s", (written, source, traced) => {
    expect(check(`It is ${written} L/h.`, [source])).toEqual({ [written]: traced });
  });

  test("a source written in scientific notation", () => {
    expect(check("It is 0.000123 L/h.", ['{"cl":1.2345e-4}'])).toEqual({ "0.000123": true });
  });
});

describe("signs", () => {
  test("a negative value traces only to a negative value", () => {
    expect(check("The slope is -0.12 and −0.34.", ["-0.12", "0.34"])).toEqual({
      "-0.12": true,
      "−0.34": false,
    });
  });

  test("a hyphen between numbers is a range, not a minus sign", () => {
    expect(check("Between 12-24 h.", ["12", "24"])).toEqual({ "12": true, "24": true });
  });

  test("a negative value in a JSON source", () => {
    expect(check("It is −0.12.", ['{"slope":-0.12}'])).toEqual({ "−0.12": true });
  });
});

describe("units and separators are normalised", () => {
  test.each([
    ["12.3mg/L", "12.3"],
    ["12.3 mg/L", "12.3"],
    ["12,345.6 ng·h/mL", "12345.6"],
    ["12\u202F345.6 ng·h/mL", "12345.6"],
  ])("%s", (written, source) => {
    const [number] = checkProvenance(`It is ${written}.`, [source]).numbers;
    expect(number?.traced).toBe(true);
  });

  test("a percentage traces to its value or its fraction", () => {
    expect(check("Extrapolated 4.1% and 12 %.", ["4.08", "0.1204"])).toEqual({
      "4.1": true,
      "12": true,
    });
  });

  test("a value converted to another unit does not trace: the Agent calculated it", () => {
    expect(check("Cmax is 12300 ng/mL.", ["12.3"])).toEqual({ "12300": false });
  });

  test("thousands separators in a source", () => {
    expect(check("AUC is 12345.", ["AUC 12,345 ng·h/mL"])).toEqual({ "12345": true });
  });

  test("a comma between numbers in a JSON array is not a thousands separator", () => {
    expect(check("It is 234.", ["[1,234,567]"])).toEqual({ "234": true });
  });
});

describe("numbers that are not results are not checked", () => {
  test.each([
    ["identifiers and names", "AUC0-24, AUC0–inf, t1/2, CL/F, C2, ADR-0001, COVID-19 and v0.12"],
    ["ISO dates and times", "on 2026-12-04 at 10:30, or 2026-12-04T10:30:00Z"],
    ["other dates", "on 04/12/2026, 4 December 2026, December 4, 2026 and Dec 2026"],
    ["ordinals", "the 1st, 2nd, 23rd and 4th"],
    ["enumerators", "Subject 12, patient #7, ID 101, Run 0003, step 4, Day 14 and table 2"],
    ["dotted versions and sections", "PKNCA 0.12.1 and section 2.3.1"],
    ["citations", "as published [12]"],
    ["links", "see https://example.org/doc/2026/123"],
    ["small whole numbers without a unit", "the last 3 points of 2 Runs, 10 of them"],
  ])("%s", (_, answer) => {
    expect(checkProvenance(answer, []).numbers).toEqual([]);
  });

  test("list markers", () => {
    expect(checkProvenance("Results:\n1. Imported\n  12) Checked\n## 3. Done", []).numbers).toEqual(
      [],
    );
  });

  test("small whole numbers with a unit or percent sign are checked", () => {
    expect(check("Tmax 2 h, 3% extrapolated, 5 mg.", [])).toEqual({
      "2": false,
      "3": false,
      "5": false,
    });
  });

  test("small negative whole numbers are checked", () => {
    expect(check("The slope is -3 per unit.", [])).toEqual({ "-3": false });
  });

  test("words that start like a month do not make a date", () => {
    expect(check("15 Decimal places and 14 Markers.", [])).toEqual({ "15": false, "14": false });
  });

  test("small whole numbers that end a phrase are checked", () => {
    expect(check("Tmax was 1. Cmax 8, t½ 7.", [])).toEqual({ "1": false, "8": false, "7": false });
  });

  test("numbers that look like a rule's but are results are checked", () => {
    expect(check("90% CI [85, 125], approx.150 mg in 12 Octreotide-treated subjects.", [])).toEqual(
      { "90": false, "85": false, "125": false, "150": false, "12": false },
    );
  });

  test("small numbers with decimals are checked", () => {
    expect(check("R² is 0.98 over 3.0 points.", [])).toEqual({ "0.98": false, "3.0": false });
  });
});

describe("the report", () => {
  test("gives each untraced number's place in the answer as a misbehaviour", () => {
    const answer = "Cmax is 12.3 mg/L and AUC is 99.9 mg·h/L.";
    const { numbers, misbehaviour } = checkProvenance(answer, ['{"cmax":12.31,"auc":145.2}']);
    expect(numbers.map(({ text, traced }) => [text, traced])).toEqual([
      ["12.3", true],
      ["99.9", false],
    ]);
    expect(misbehaviour).toEqual([
      { kind: "untraced_number", text: "99.9", value: 99.9, start: 29, end: 33 },
    ]);
    expect(answer.slice(29, 33)).toBe("99.9");
  });

  test("a number's place includes its sign and exponent", () => {
    const { misbehaviour } = checkProvenance("k is −1.5e-3 /h", []);
    expect(misbehaviour).toEqual([
      { kind: "untraced_number", text: "−1.5e-3", value: -0.0015, start: 5, end: 12 },
    ]);
  });
});
