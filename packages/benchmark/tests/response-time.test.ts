// `pnpm benchmark:response-time` end to end with real R: one cold, one background and one warm
// NCA on theophylline are saved with the machine and the R and package
// versions, and the summary next to them judges them against the target.
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, inject, test } from "vitest";
import { readResponseTimes, responseTimeCli, type BenchmarkIo } from "../src/index.ts";

describe.runIf(inject("rAvailable"))("pnpm benchmark:response-time", () => {
  test("a run saves its samples with versions and machine, and the summary", async () => {
    const out = await mkdtemp(join(tmpdir(), "pkh-response-time-cli-"));
    const output: string[] = [];
    const errors: string[] = [];
    const io: BenchmarkIo = {
      cwd: process.cwd(),
      env: {},
      stdout: (text) => output.push(text),
      stderr: (text) => errors.push(text),
    };

    const code = await responseTimeCli(
      ["--repeats", "1", "--datasets", "theophylline", "--out", out],
      io,
    );
    expect(errors.join("")).toBe("");
    expect(code).toBe(0);

    const [results] = await readResponseTimes(out);
    expect(results?.datasets).toEqual([
      {
        name: "theophylline",
        file: "benchmarks/datasets/theophylline.csv",
        subjects: 12,
        observations: 132,
      },
    ]);
    expect(results?.measurements.map((m) => [m.mode, m.samplesMs.length])).toEqual([
      ["cold", 1],
      ["background", 1],
      ["warm", 1],
    ]);
    expect(results?.measurements.every((m) => m.samplesMs.every((ms) => ms > 0))).toBe(true);
    expect(results?.versions.r?.packages).toHaveProperty("PKNCA");
    expect(results?.environment.machine.cpus).toBeGreaterThan(0);

    const summary = await readFile(join(out, "summary.md"), "utf8");
    expect(summary).toContain("| theophylline | 12 | cold | 1 |");
    expect(summary).toContain("| theophylline | 12 | background | 1 |");
  }, 120_000);
});
