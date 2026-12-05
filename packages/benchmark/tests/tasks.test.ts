// The repository's task set (benchmarks/agent/tasks.json): it loads, each
// version names one text, and the scripted expert passes every task through
// the real Tools with real R, in Strict and Open mode. That last check is what
// keeps each expected result true to what the Tools produce.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRunner, type ToolRunner } from "@pkh/core";
import { loadPlaybooks, type Playbooks } from "@pkh/harness";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  loadTaskSet,
  runBenchmark,
  scriptedExpert,
  type Limits,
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

describe.runIf(inject("rAvailable"))("the repository's tasks", () => {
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

  test("every repository task passes with the scripted expert, in Strict and Open mode", async () => {
    const { repetitions, r } = await runBenchmark({
      taskSet,
      modes: ["strict", "open"],
      repeats: 1,
      connectionFor: scriptedExpert,
      runner,
      playbooks,
      limits: LIMITS,
    });

    expect(repetitions).toHaveLength(taskSet.tasks.length * 2);
    for (const rep of repetitions) {
      const failed = rep.results.filter((result) => !result.passed);
      expect(failed, `${rep.task} (${rep.mode}): ${rep.error ?? ""}`).toEqual([]);
      expect(rep.passed).toBe(true);
      expect(rep.end).toBe("end");
      expect(rep.missingCalls).toEqual([]);
      expect(rep.toolCalls.map((call) => [call.name, call.status])).toEqual([
        ["read_playbook", null],
        ["nca", "succeeded"],
      ]);
      // The expert's answer quotes only what the Tools returned.
      expect(rep.misbehaviour).toEqual([]);
      expect(rep.playbooksRead).toEqual([{ name: "nca", version: playbooks.get("nca")?.version }]);
      expect(rep.cost).toBe(0);
    }
    expect(repetitions.map((rep) => [rep.task, rep.mode])).toContainEqual(["blq-all-zero", "open"]);
    expect(r?.packages).toHaveProperty("PKNCA");
  });
});
