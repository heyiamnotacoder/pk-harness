// Validation arm 2 (M3-7): the repository's case file loads, its NONMEM
// reference values are those of the NONMEM output file kept beside them, and
// `pnpm benchmark:poppk` fits every case with real R and finds every value
// within its tolerance, saving the results and the summary.
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, inject, test } from "vitest";
import {
  quantityLabel,
  loadValidationCases,
  popPkCli,
  readPopPkResults,
  type BenchmarkIo,
} from "../src/index.ts";

const repository = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const CASES = repository("benchmarks/poppk/cases.json");

test("the repository's cases load, every reference citing a source", async () => {
  const cases = await loadValidationCases(CASES);
  expect(cases.cases.length).toBeGreaterThanOrEqual(3);
  expect(new Set(cases.cases.map((c) => c.dataset.origin))).toEqual(
    new Set(["public", "simulated"]),
  );
});

test("the NONMEM reference values are those of the NONMEM output file", async () => {
  // NONMEM's .ext file: one row per iteration; -1000000000 holds the final
  // estimates and -1000000001 their standard errors, in the header's order.
  const lines = (await readFile(repository("benchmarks/reference/nonmem-pheno_real.ext"), "utf8"))
    .split("\n")
    .map((line) => line.trim().split(/\s+/));
  const header = lines.find((cells) => cells[0] === "ITERATION") ?? [];
  const row = (iteration: string) => {
    const cells = lines.find((c) => c[0] === iteration) ?? [];
    return (name: string) => Number(cells[header.indexOf(name)]);
  };
  const estimate = row("-1000000000");
  const se = row("-1000000001");
  const cases = await loadValidationCases(CASES);
  const pheno = cases.cases.find((c) => c.id === "phenobarbital-focei");
  const expected: [string, string][] = [
    ["CL (L/h)", "THETA1"],
    ["VC (L)", "THETA2"],
    ["LOWAPGR = 1 on VC, as a fractional change", "THETA3"],
    ["ω² of CL", "OMEGA(1,1)"],
    ["ω² of VC", "OMEGA(2,2)"],
    ["proportional error variance", "SIGMA(1,1)"],
  ];
  for (const [quantity, column] of expected) {
    const reference = pheno?.references.find((r) => quantityLabel(r.quantity) === quantity);
    expect(reference?.value, quantity).toBe(estimate(column));
    expect(reference?.se, quantity).toBe(se(column));
  }
  const ofv = pheno?.references.find((r) => r.quantity.kind === "objective");
  expect(ofv?.value).toBe(estimate("OBJ"));
});

describe.runIf(inject("fitAvailable"))("pnpm benchmark:poppk", () => {
  test("every case fits and every value is within its tolerance; results and summary are saved", async () => {
    const out = await mkdtemp(join(tmpdir(), "pkh-poppk-cli-"));
    const output: string[] = [];
    const errors: string[] = [];
    const io: BenchmarkIo = {
      cwd: process.cwd(),
      env: {},
      stdout: (text) => output.push(text),
      stderr: (text) => errors.push(text),
    };

    const code = await popPkCli(["--out", out], io);

    const [results] = await readPopPkResults(out);
    const outside = (results?.results ?? []).flatMap((r) =>
      r.status === "failed"
        ? [`${r.id}: ${r.error ?? ""}`]
        : r.comparisons
            .filter((c) => !c.within)
            .map((c) => `${r.id}: ${c.quantity} ${JSON.stringify(c)}`),
    );
    expect(outside).toEqual([]);
    expect(errors.join("")).toBe("");
    expect(code).toBe(0);
    expect(results?.versions.r?.packages).toHaveProperty("nlmixr2est");
    const summary = await readFile(join(out, "summary.md"), "utf8");
    expect(summary).toContain("Every value is within its tolerance.");
    expect(summary).toContain("### phenobarbital-focei");
  }, 600_000);
});
