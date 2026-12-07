// Model references and the summary every fitted Model carries, which later
// Tools (diagnostics, comparison, Model History) read from Run outputs.
import { describe, expect, test } from "vitest";
import { fittedModel, formatModelReference, parseModelReference } from "../index.ts";

describe("a Model reference", () => {
  test("names a fitting Run, or one Candidate Model of a Run", () => {
    expect(parseModelReference("0007")).toEqual({ run: "0007", candidate: null });
    expect(parseModelReference("0012/two-cmt")).toEqual({ run: "0012", candidate: "two-cmt" });
    expect(formatModelReference({ run: "0012", candidate: "two-cmt" })).toBe("0012/two-cmt");
  });

  test.each(["7", "run-7", "0007/", "0007/Two Cmt", "0007/a/b"])("refuses %s", (text) => {
    expect(() => parseModelReference(text)).toThrow(/is not a Model reference/);
  });
});

describe("the fitted Model summary", () => {
  test("holds what comparing and listing Models needs, and nothing record-level", () => {
    const summary = fittedModel.parse({
      label: null,
      description:
        "One-compartment Model with first-order absorption and linear elimination; no between-subject variability; no covariate effects; proportional residual error.",
      custom: false,
      basedOn: "0003",
      datasetFingerprint: "sha256:abc",
      estimation: { method: "focei", seed: null },
      blq: null,
      objectiveFunction: 123.4,
      aic: 133.4,
      bic: 140.2,
      estimatedParameters: 5,
      subjects: 12,
      observations: 132,
    });
    expect(summary.basedOn).toBe("0003");
    // A Candidate Model of the same Run may be named alone (a covariate search's).
    expect(fittedModel.parse({ ...summary, basedOn: "f1-cl-wt" }).basedOn).toBe("f1-cl-wt");
    expect(() => fittedModel.parse({ ...summary, basedOn: "Run 3" })).toThrow();
  });
});
