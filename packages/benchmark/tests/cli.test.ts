// `pnpm benchmark:agent` end to end with the scripted expert: a run saves a
// results file with its versions and machine, and the summary next to it.
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, inject, test } from "vitest";
import { benchmarkCli, readResults, type BenchmarkIo } from "../src/index.ts";

function io(): BenchmarkIo & { readonly out: string[]; readonly err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    cwd: process.cwd(),
    env: {},
    out,
    err,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  };
}

describe.runIf(inject("rAvailable"))("pnpm benchmark:agent run", () => {
  test("the scripted expert's run is saved with its versions, then summarized", async () => {
    const out = await mkdtemp(join(tmpdir(), "pkh-benchmark-cli-"));
    const console = io();
    const code = await benchmarkCli(
      [
        "run",
        "--provider",
        "scripted",
        "--repeats",
        "2",
        "--tasks",
        "theophylline-oral",
        "--out",
        out,
      ],
      console,
    );
    expect(console.err.join("")).toBe("");
    expect(code).toBe(0);
    expect(console.out.join("")).toContain("theophylline-oral open #2: passed");

    const [results] = await readResults(out);
    expect(results?.connection).toMatchObject({
      service: "scripted",
      languageModel: "scripted-expert",
    });
    expect(results?.repetitions.map((rep) => [rep.mode, rep.index, rep.passed])).toEqual([
      ["strict", 1, true],
      ["strict", 2, true],
      ["open", 1, true],
      ["open", 2, true],
    ]);
    expect(results?.versions.tools.map((tool) => tool.name)).toContain("nca");
    expect(results?.versions.playbooks.map((playbook) => playbook.name)).toContain("nca");
    expect(results?.versions.r?.packages).toHaveProperty("PKNCA");
    expect(results?.environment.machine.cpus).toBeGreaterThan(0);

    const summary = await readFile(join(out, "summary.md"), "utf8");
    expect(summary).toContain("| scripted | scripted-expert | strict | 1.2.0 | 2/2 | n/a |");
    expect(summary).toContain("| scripted | scripted-expert | open | 1.2.0 | 2/2 | n/a |");
  });
});

describe("usage", () => {
  test.each([
    [["run"], "--provider"],
    [["run", "--provider", "scripted", "--repeats", "0"], "--repeats"],
    [["run", "--provider", "scripted", "--modes", "loose"], "--modes"],
    [["run", "--provider", "scripted", "--bogus"], "bogus"],
    [["benchmark"], 'Unknown command "benchmark"'],
  ])("%j is refused", async (args, message) => {
    const console = io();
    expect(await benchmarkCli(args, console)).toBe(2);
    expect(console.err.join("")).toContain(message);
  });

  test("an unknown task is named before anything runs", async () => {
    const console = io();
    const code = await benchmarkCli(
      [
        "run",
        "--provider",
        "scripted",
        "--tasks",
        "nope",
        "--out",
        await mkdtemp(join(tmpdir(), "pkh-")),
      ],
      console,
    );
    expect(code).toBe(1);
    expect(console.err.join("")).toContain("Unknown task nope");
  });
});
