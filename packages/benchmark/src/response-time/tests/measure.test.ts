// What the response-time benchmark times: a cold sample starts a new runner
// (so a new R process) for each NCA; a background sample is the first NCA of
// a new warm runner, as a chat opens one, after a pause in which its R starts;
// a warm sample reuses one runner whose R is already running. None includes
// the import, the pause or closing R.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Project, RunRecord, ToolRunner } from "@pkh/core";
import { expect, test } from "vitest";
import { measureResponseTimes, type BenchmarkDataset, type RunnerKind } from "../index.ts";

const R = { version: "4.4.1", packages: { PKNCA: "0.12.1" } };

function record(project: Project, tool: string, output: unknown): RunRecord {
  return {
    id: "0001",
    tool: { name: tool, version: "1.0.0" },
    status: "succeeded",
    summary: "",
    startedAt: "",
    finishedAt: "",
    input: {},
    output,
    versions: { pkh: "0.0.0", r: tool === "nca" ? R : null },
    datasetFingerprint: null,
    files: [],
    script: null,
    runFiles: [],
  };
}

/**
 * A clock and runners that advance it: a cold runner's first NCA takes
 * 1000 ms (R starting) and every other NCA 100 ms, since a warm runner starts
 * R before it is asked; an import takes 50 ms. Everything a runner is asked to
 * do is logged with the runner's number and whether it is warm, as are pauses.
 */
function fakes() {
  let clock = 0;
  const log: string[] = [];
  let runners = 0;
  const wait = (ms: number) => {
    log.push(`wait ${String(ms)}`);
    clock += ms;
    return Promise.resolve();
  };
  const createRunner = (kind: RunnerKind): ToolRunner => {
    const n = `${String(++runners)}${kind === "warm" ? " warm" : ""}`;
    // A warm runner's R has started before it is asked for anything.
    let rStarted = kind === "warm";
    return {
      run(project, tool) {
        log.push(`${n}: ${tool}`);
        if (tool === "import-dataset") {
          clock += 50;
          return Promise.resolve(record(project, tool, { subjects: 12, observations: 132 }));
        }
        clock += rStarted ? 100 : 1000;
        rStarted = true;
        return Promise.resolve(record(project, tool, {}));
      },
      close() {
        log.push(`${n}: close`);
        clock += 5000;
        return Promise.resolve();
      },
      rerun: () => Promise.reject(new Error("not used")),
      preview: () => Promise.reject(new Error("not used")),
    };
  };
  return { createRunner, now: () => clock, wait, log };
}

test("cold samples start R for each NCA; background samples are a warm runner's first NCA, after an untimed pause; warm samples reuse running R, after an untimed warm-up", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "pkh-response-time-"));
  const dataset: BenchmarkDataset = {
    name: "theophylline",
    file: "theophylline.csv",
    import: { origin: "public", units: { TIME: "h" } },
  };
  const { createRunner, now, wait, log } = fakes();

  const result = await measureResponseTimes({
    datasets: [dataset],
    repeats: 2,
    root: "/benchmarks",
    workspace,
    createRunner,
    now,
    wait,
  });

  expect(result.measurements).toEqual([
    { dataset: "theophylline", mode: "cold", samplesMs: [1000, 1000] },
    { dataset: "theophylline", mode: "background", samplesMs: [100, 100] },
    { dataset: "theophylline", mode: "warm", samplesMs: [100, 100] },
  ]);
  expect(result.datasets).toEqual([
    { name: "theophylline", file: "theophylline.csv", subjects: 12, observations: 132 },
  ]);
  expect(result.r).toEqual(R);
  expect(log).toEqual([
    "1: import-dataset",
    "1: close",
    "2: nca",
    "2: close",
    "3: nca",
    "3: close",
    "wait 5000",
    "4 warm: nca",
    "4 warm: close",
    "wait 5000",
    "5 warm: nca",
    "5 warm: close",
    "6 warm: nca",
    "6 warm: nca",
    "6 warm: nca",
    "6 warm: close",
  ]);
});

test("a failed NCA Run stops the benchmark rather than being timed", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "pkh-response-time-"));
  const { createRunner, now } = fakes();
  const failing = (kind: RunnerKind): ToolRunner => {
    const runner = createRunner(kind);
    return {
      ...runner,
      async run(project, tool, input) {
        const run = await runner.run(project, tool, input);
        return tool === "nca"
          ? {
              ...run,
              status: "failed",
              summary: "R was not found",
              error: { message: "R was not found" },
            }
          : run;
      },
    };
  };
  await expect(
    measureResponseTimes({
      datasets: [
        { name: "theophylline", file: "theophylline.csv", import: { origin: "public", units: {} } },
      ],
      repeats: 1,
      root: "/benchmarks",
      workspace,
      createRunner: failing,
      now,
    }),
  ).rejects.toThrow("NCA on theophylline failed: R was not found");
});
