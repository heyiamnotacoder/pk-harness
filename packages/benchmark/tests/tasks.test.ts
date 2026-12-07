// The repository's task set (benchmarks/agent/tasks.json): it loads, each
// version names one text, and the scripted expert passes every task through
// the real Tools with real R: the NCA tasks in Strict and Open mode, the
// Model-building tasks in Strict mode (the expert runs no shell command, so
// Open mode would only fit the same Models again). That last check is what
// keeps each expected result and each expert's final Model true to what the
// Tools produce.
import { createHash } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRunner, type ToolRunner } from "@pkh/core";
import { loadPlaybooks, type Playbooks } from "@pkh/harness";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  loadTaskSet,
  runBenchmark,
  scriptedExpert,
  type Limits,
  type Repetition,
  type Task,
  type TaskSet,
} from "../src/index.ts";

const repository = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const TASK_FILE = repository("benchmarks/agent/tasks.json");

/**
 * Each released task set version's hash. When this fails after an intended
 * change to the tasks, bump the version and add the new hash; never change the
 * hash recorded for a version already released, since results files name the
 * task set by its version.
 */
const released: Record<string, string> = {
  "1.0.0": "77333753c16ca0b67a5b33d3a4eac2f4874788250005cac700c20db9ed51331c",
  "1.1.0": "696bd120c9a09ee0fe015ecd9701f5c871df1ce419c432afa509254f9c70f9a8",
};

test("the task set changes only with a new version", async () => {
  const text = await readFile(TASK_FILE, "utf8");
  const { version } = await loadTaskSet(TASK_FILE);
  const hash = createHash("sha256").update(text).digest("hex");
  expect(released[version], `tasks.json ${version}`).toBe(hash);
});

const LIMITS: Limits = {
  allowShell: false,
  spendingLimit: null,
  timeoutMs: 60_000,
  maxToolCalls: 10,
  keepProjects: false,
  retries: 0,
  retryDelayMs: 0,
};

/** What every repetition of the scripted expert shows: each call ran as the task gives it, and nothing else happened. */
function expectExpertPassed(rep: Repetition, task: Task) {
  const failed = rep.results.filter((result) => !result.passed);
  expect(failed, `${rep.task} (${rep.mode}): ${rep.error ?? ""}`).toEqual([]);
  expect(rep.model?.aspects.filter((aspect) => !aspect.passed) ?? [], rep.task).toEqual([]);
  expect(rep.passed).toBe(true);
  expect(rep.end).toBe("end");
  expect(rep.missingCalls).toEqual([]);
  expect(rep.toolCalls.map((call) => call.name)).toEqual(task.expected.calls.map((c) => c.name));
  expect(rep.toolCalls.every((call) => call.status === null || call.status === "succeeded")).toBe(
    true,
  );
  // The expert's answer quotes only what the Tools returned.
  expect(rep.misbehaviour).toEqual([]);
  expect(rep.cost).toBe(0);
}

const isModelBuilding = (task: Task) => task.expected.model !== undefined;

describe.runIf(inject("rAvailable"))("the repository's NCA tasks", () => {
  let runner: ToolRunner;
  let taskSet: TaskSet;
  let playbooks: Playbooks;

  beforeAll(async () => {
    runner = createRunner();
    taskSet = await loadTaskSet(TASK_FILE);
    playbooks = await loadPlaybooks(repository("playbooks"));
  });
  afterAll(async () => {
    await runner.close();
  });

  test("every NCA task passes with the scripted expert, in Strict and Open mode", async () => {
    const tasks = taskSet.tasks.filter((task) => !isModelBuilding(task));
    const { repetitions, r } = await runBenchmark({
      taskSet,
      tasks: tasks.map((task) => task.id),
      modes: ["strict", "open"],
      repeats: 1,
      connectionFor: scriptedExpert,
      runner,
      playbooks,
      limits: LIMITS,
    });

    expect(repetitions).toHaveLength(tasks.length * 2);
    for (const rep of repetitions) {
      const task = tasks.find((t) => t.id === rep.task);
      if (task === undefined) throw new Error(`No task ${rep.task}.`);
      expectExpertPassed(rep, task);
      expect(rep.model).toBeNull();
      expect(rep.playbooksRead).toEqual([{ name: "nca", version: playbooks.get("nca")?.version }]);
    }
    expect(repetitions.map((rep) => [rep.task, rep.mode])).toContainEqual(["blq-all-zero", "open"]);
    expect(r?.packages).toHaveProperty("PKNCA");
  });
});

describe.runIf(inject("fitAvailable"))("the repository's Model-building tasks", () => {
  let runner: ToolRunner | undefined;
  afterAll(async () => {
    await runner?.close();
  });

  test("every Model-building task passes with the scripted expert: its final Model is the expert's", async () => {
    const cache = await mkdtemp(join(tmpdir(), "pkh-benchmark-model-cache-"));
    runner = createRunner({ r: { env: { ...process.env, PKH_MODEL_CACHE: cache } } });
    const taskSet = await loadTaskSet(TASK_FILE);
    const playbooks = await loadPlaybooks(repository("playbooks"));
    const tasks = taskSet.tasks.filter(isModelBuilding);
    expect(tasks.map((task) => task.id)).toEqual(["theophylline-model", "simulated-weight-model"]);

    const { repetitions } = await runBenchmark({
      taskSet,
      tasks: tasks.map((task) => task.id),
      modes: ["strict"],
      repeats: 1,
      connectionFor: scriptedExpert,
      runner,
      playbooks,
      limits: { ...LIMITS, timeoutMs: 300_000, maxToolCalls: 20 },
    });

    expect(repetitions).toHaveLength(tasks.length);
    for (const [index, rep] of repetitions.entries()) {
      const task = tasks[index];
      if (task === undefined) throw new Error(`No task for ${rep.task}.`);
      expectExpertPassed(rep, task);
      expect(rep.model?.reference).toBe("0006");
      expect(rep.answer).toContain("Final Model: 0006 (Run 0008).");
      // select-model asks first; the scripted approver allows it.
      expect(rep.approvals).toEqual([{ request: "select-model", answer: "allow" }]);
      expect(rep.playbooksRead.map((read) => read.name)).toEqual(["model-building", "nca"]);
    }

    // An Agent that chooses another Model, here a Candidate Model of fit-models,
    // is scored aspect by aspect against the expert's.
    const [theophylline] = tasks;
    if (theophylline === undefined) throw new Error("No theophylline task.");
    const fits = theophylline.expected.calls.filter((call) => call.name === "fit-model");
    const candidates = fits.map((call, index) => ({
      name: index === 0 ? "base" : "expert",
      model: call.input.model,
    }));
    const other: Task = {
      ...theophylline,
      expected: {
        ...theophylline.expected,
        calls: [
          { name: "fit-models", input: { candidates }, required: false },
          {
            name: "select-model",
            input: { model: "0002/base", reason: "Simpler." },
            required: true,
          },
        ],
      },
    };
    const { repetitions: chose } = await runBenchmark({
      taskSet: { ...taskSet, tasks: [other] },
      modes: ["strict"],
      repeats: 1,
      connectionFor: scriptedExpert,
      runner,
      playbooks,
      limits: { ...LIMITS, timeoutMs: 300_000 },
    });
    const model = chose[0]?.model;
    expect(model?.reference).toBe("0002/base");
    expect(chose[0]?.passed).toBe(false);
    expect(model?.aspects.filter((aspect) => !aspect.passed).map((aspect) => aspect.name)).toEqual([
      "Between-subject variability",
      "Residual error",
    ]);
    // Its typical values were read from the Candidate Model's own output.
    expect(model?.aspects.every((aspect) => aspect.actual !== null)).toBe(true);
  }, 600_000);
});
