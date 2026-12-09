// Validation arm 1 (V1-2): the repository's case file loads, and
// `pnpm benchmark:nca` runs every case with real R and finds every subject's
// results equal to the reference's or within the tolerance, saving the
// results and the summary.
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, inject, test } from "vitest";
import { loadNcaCases, ncaCli, readNcaResults, type BenchmarkIo } from "../src/index.ts";

const CASES = fileURLToPath(new URL("../../../benchmarks/nca/cases.json", import.meta.url));

test("the repository's cases load, each citing a known source", async () => {
  const cases = await loadNcaCases(CASES);
  expect(cases.cases.map((c) => c.reference.source)).toEqual([
    ...Array<string>(6).fill("winnonlin"),
    "noncompart-analytic",
  ]);
});

describe.runIf(inject("rAvailable"))("pnpm benchmark:nca", () => {
  test("every subject of every case agrees with its reference; results and summary are saved", async () => {
    const out = await mkdtemp(join(tmpdir(), "pkh-nca-cli-"));
    const output: string[] = [];
    const errors: string[] = [];
    const io: BenchmarkIo = {
      cwd: process.cwd(),
      env: {},
      stdout: (text) => output.push(text),
      stderr: (text) => errors.push(text),
    };

    const code = await ncaCli(["--out", out], io);

    const [results] = await readNcaResults(out);
    const outside = (results?.results ?? []).flatMap((r) =>
      r.status === "failed"
        ? [`${r.id}: ${r.error ?? ""}`]
        : r.comparisons.filter((c) => !c.within).map((c) => `${r.id}: ${JSON.stringify(c)}`),
    );
    expect(outside).toEqual([]);
    expect(errors.join("")).toBe("");
    expect(code).toBe(0);
    // 12 theophylline subjects twice, 6 indomethacin subjects four times, one BLQ subject.
    expect(results?.results.flatMap((r) => r.comparisons)).toHaveLength((24 + 24 + 1) * 13);
    const summary = await readFile(join(out, "summary.md"), "utf8");
    expect(summary).toContain("Every value of every subject is equal to the reference's");
    expect(summary).toContain("### blq-all-zero");
  }, 300_000);
});
