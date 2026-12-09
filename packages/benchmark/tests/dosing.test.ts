// Validation arm 4 (M5-5): the repository's case file loads and covers every
// Published Model in the library, figures.R prints the numbers the explained
// differences cite, and `pnpm benchmark:dosing` runs every
// case with real R and finds every check agreeing with its paper (within its
// tolerance, or outside it for the reason the case gives), saving the results
// and the summary.
import { execFile } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadLibrary } from "@pkh/core";
import { describe, expect, inject, test } from "vitest";
import {
  agrees,
  dosingCli,
  loadDosingCases,
  readDosingResults,
  type BenchmarkIo,
} from "../src/index.ts";

const repository = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const CASES = repository("benchmarks/dosing/cases.json");

test("the repository's cases load and cover every Published Model in the library", async () => {
  const cases = await loadDosingCases(CASES);
  const library = await loadLibrary(repository("library"));
  const models = library.drugs.flatMap((d) => d.models.map((m) => m.id));
  expect(new Set(cases.cases.flatMap((c) => c.input.models))).toEqual(new Set(models));
});

test.runIf(inject("rAvailable"))(
  "figures.R still prints the numbers the explained differences cite",
  async () => {
    const { stdout } = await promisify(execFile)("Rscript", [
      repository("benchmarks/dosing/figures.R"),
    ]);
    const row = (label: string) => stdout.split("\n").find((line) => line.startsWith(label)) ?? "";
    // Purwonugroho et al.'s Figure 6 is the fifth dose: its troughs 19.3, 13.6 and 10.3 mg/L.
    expect(row("60 mL/min, fifth dose")).toMatch(/peak +48\.4 +trough +19\.27/);
    expect(row("80 mL/min, fifth dose")).toMatch(/peak +43\.3 +trough +13\.89/);
    expect(row("100 mL/min, fifth dose")).toMatch(/peak +39\.8 +trough +10\.38/);
    expect(row("60 mL/min, steady state over 1.67 h")).toMatch(/trough +22\.84/);
    // Rosario et al.'s Figure 2 peaks match 1-h infusions; the library infuses over 30 minutes.
    expect(row("105 mL/min every 24 h, steady state over 1.00 h")).toMatch(/peak +27\.2 /);
    expect(row("25 mL/min every 48 h, steady state over 1.00 h")).toMatch(/peak +30\.4 /);
    expect(row("105 mL/min every 24 h, steady state over 0.50 h")).toMatch(/peak +30\.0 /);
    expect(row("25 mL/min every 48 h, steady state over 0.50 h")).toMatch(/peak +31\.9 /);
  },
);

describe.runIf(inject("fitAvailable"))("pnpm benchmark:dosing", () => {
  test("every case runs and every check agrees with its paper; results and summary are saved", async () => {
    const out = await mkdtemp(join(tmpdir(), "pkh-dosing-cli-"));
    const output: string[] = [];
    const errors: string[] = [];
    const io: BenchmarkIo = {
      cwd: process.cwd(),
      env: {},
      stdout: (text) => output.push(text),
      stderr: (text) => errors.push(text),
    };

    const code = await dosingCli(["--out", out], io);

    const [results] = await readDosingResults(out);
    const disagree = (results?.results ?? []).flatMap((r) =>
      r.status === "failed"
        ? [`${r.id}: ${r.error ?? ""}`]
        : r.comparisons
            .filter((c) => !agrees(c))
            .map((c) => `${r.id}: ${c.check} ${JSON.stringify(c)}`),
    );
    expect(disagree).toEqual([]);
    expect(errors.join("")).toBe("");
    expect(code).toBe(0);
    expect(results?.versions.r?.packages).toHaveProperty("rxode2");
    const summary = await readFile(join(out, "summary.md"), "utf8");
    expect(summary).toContain("Every check agrees with its paper");
    expect(summary).toContain("### buelga-typical-patient");
  }, 600_000);
});
