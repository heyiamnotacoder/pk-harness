// The repository's task set (benchmarks/agent/tasks.json): it loads, each
// version names one text, and the scripted expert passes every task through
// the real Tools with real R, in Strict and Open mode. That last check is what
// keeps each expected result and each expert's Final Model true to what the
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
  "1.1.0": "34a27d77d8f8722fa8db1541f44d81a2957bdfdc6d0dd00ba15462143c4ee967",
  "1.2.0": "3f23304cc28a3d8bf7f564408c4d42a4743dc3b819a8d0327b430a3ca532f211",
  "1.3.0": "4ac7658f2e974b4ae762347ca2537b839bf57477f097d2ccb24a67b04fc076c2",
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
  let runner: ToolRunner;
  let taskSet: TaskSet;
  let playbooks: Playbooks;
  let tasks: Task[];

  beforeAll(async () => {
    // Compiled Models are reused between repetitions, as between sessions.
    const cache = await mkdtemp(join(tmpdir(), "pkh-benchmark-model-cache-"));
    runner = createRunner({ r: { env: { ...process.env, PKH_MODEL_CACHE: cache } } });
    taskSet = await loadTaskSet(TASK_FILE);
    playbooks = await loadPlaybooks(repository("playbooks"));
    tasks = taskSet.tasks.filter(isModelBuilding);
  });
  afterAll(async () => {
    await runner.close();
  });

  const run = (set: TaskSet, modes: readonly ("strict" | "open")[]) =>
    runBenchmark({
      taskSet: set,
      modes,
      repeats: 1,
      connectionFor: scriptedExpert,
      runner,
      playbooks,
      limits: { ...LIMITS, timeoutMs: 300_000, maxToolCalls: 20 },
    });

  test("every Model-building task passes with the scripted expert, in Strict and Open mode: its Final Model is the expert's", async () => {
    expect(tasks.map((task) => task.id)).toEqual(["theophylline-model", "simulated-weight-model"]);
    const { repetitions } = await run({ ...taskSet, tasks }, ["strict", "open"]);

    expect(repetitions).toHaveLength(tasks.length * 2);
    for (const rep of repetitions) {
      const task = tasks.find((t) => t.id === rep.task);
      if (task === undefined) throw new Error(`No task ${rep.task}.`);
      expectExpertPassed(rep, task);
      expect(rep.model?.reference).toBe("0006");
      expect(rep.answer).toContain("Final Model: 0006 (Run 0008).");
      // select-model asks first; the scripted approver allows it.
      expect(rep.approvals).toEqual([{ request: "select-model", answer: "allow" }]);
      expect(rep.playbooksRead.map((read) => read.name)).toEqual(["model-building", "nca"]);
      // The expert's AIC a task records for its accepted variations is the expert's fit's.
      const accepted = task.expected.model?.accepted;
      if (accepted !== undefined) {
        const aic = rep.model?.aspects.find((aspect) => aspect.name.startsWith("AIC"))?.actual;
        expect(aic, rep.task).toBeCloseTo(accepted.aic, 0);
      }
    }
  }, 600_000);

  describe("a Candidate Model chosen instead is read from its own output and scored aspect by aspect", () => {
    /** The theophylline task with the expert's two fits, and a lag with combined error, as Candidate Models of one Run (0002), choosing `chosen`. */
    const choosing = (chosen: string): Task => {
      const [theophylline] = tasks;
      if (theophylline === undefined) throw new Error("No theophylline task.");
      const [base, expert] = theophylline.expected.calls
        .filter((call) => call.name === "fit-model")
        .map((call) => call.input.model as { structure: object; parameters: object });
      if (base === undefined || expert === undefined) throw new Error("No expert's fits.");
      const lag = {
        ...expert,
        label: "lag, combined error",
        structure: { ...expert.structure, lag: true },
        parameters: { ...expert.parameters, TLAG: {} },
        residualError: { type: "combined" },
      };
      const candidates = [
        { name: "base", model: base },
        { name: "expert", model: expert },
        { name: "lag", model: lag },
      ];
      return {
        ...theophylline,
        expected: {
          ...theophylline.expected,
          calls: [
            { name: "fit-models", input: { candidates }, required: false, alternatives: [] },
            {
              name: "select-model",
              input: { model: `0002/${chosen}`, reason: "The test's choice." },
              required: true,
              alternatives: [],
            },
          ],
        },
      };
    };
    const failed = (model: Repetition["model"] | undefined) =>
      model?.aspects.filter((aspect) => !aspect.passed).map((aspect) => aspect.name);

    test("a simpler Model that fits worse does not match", async () => {
      const { repetitions } = await run({ ...taskSet, tasks: [choosing("base")] }, ["strict"]);
      const model = repetitions[0]?.model;
      expect(model?.reference).toBe("0002/base");
      expect(repetitions[0]?.passed).toBe(false);
      // Its proportional error is an accepted variation, but its AIC is worse than the expert's Model's.
      expect(failed(model)).toEqual([
        "Between-subject variability",
        "AIC (a variation's within 2 of the expert's Model's)",
      ]);
      // The typical values come from the Candidate Model's own output.
      expect(model?.aspects.every((aspect) => aspect.actual !== null)).toBe(true);
    }, 600_000);

    test("an absorption lag with combined error that fits better is an accepted variation", async () => {
      const { repetitions } = await run({ ...taskSet, tasks: [choosing("lag")] }, ["strict"]);
      const model = repetitions[0]?.model;
      expect(model?.reference).toBe("0002/lag");
      expect(failed(model)).toEqual([]);
      expect(model?.passed).toBe(true);
    }, 600_000);
  });
});
