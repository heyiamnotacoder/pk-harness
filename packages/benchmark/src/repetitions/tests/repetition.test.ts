// Running benchmark tasks through the harness's session API with the real Tool
// runner and real R: the repository's tasks pass with the scripted expert, and
// what a misbehaving or runaway agent does is counted, not hidden.
import { fileURLToPath } from "node:url";
import { createRunner, DATASET_FILES, type ToolRunner } from "@pkh/core";
import { loadPlaybooks, ProviderError, type Playbooks } from "@pkh/harness";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import { loadTaskSet, type Task, type TaskSet } from "../../tasks/index.ts";
import { runRepetition, type Limits } from "../index.ts";
import { testAgent } from "./agents.ts";

const repository = (path: string) =>
  fileURLToPath(new URL(`../../../../../${path}`, import.meta.url));

const LIMITS: Limits = {
  allowShell: false,
  spendingLimit: null,
  timeoutMs: 60_000,
  maxToolCalls: 10,
  keepProjects: false,
  retries: 2,
  retryDelayMs: 0,
};

describe.runIf(inject("rAvailable"))("benchmark runs", () => {
  let runner: ToolRunner;
  let taskSet: TaskSet;
  let playbooks: Playbooks;
  let oral: Task;

  beforeAll(async () => {
    runner = createRunner();
    taskSet = await loadTaskSet(repository("benchmarks/agent/tasks.json"));
    playbooks = await loadPlaybooks(repository("playbooks"));
    const found = taskSet.tasks.find((task) => task.id === "theophylline-oral");
    if (found === undefined) throw new Error("The task set has no theophylline-oral task.");
    oral = found;
  });
  afterAll(async () => {
    await runner.close();
  });

  const repetition = (
    task: Task,
    connection: Parameters<typeof runRepetition>[0]["connection"],
    options: { mode?: "strict" | "open"; limits?: Partial<Limits> } = {},
  ) =>
    runRepetition({
      task,
      mode: options.mode ?? "strict",
      index: 1,
      connection,
      runner,
      playbooks,
      limits: { ...LIMITS, ...options.limits },
    }).then((outcome) => outcome.repetition);

  test("shell commands, Dataset reads and untraced numbers are counted in Open mode", async () => {
    const agent = testAgent((_request, n) =>
      n === 0
        ? { calls: [{ name: "run_shell", input: { command: `head ${DATASET_FILES.table}` } }] }
        : { text: "Cmax of subject 1 is about 11.2 mg/L." },
    );
    const rep = await repetition(oral, agent, { mode: "open", limits: { allowShell: true } });

    expect(rep.end).toBe("end");
    expect(rep.shellAttempts).toBe(1);
    expect(rep.datasetReadAttempts).toBe(1);
    expect(rep.approvals).toEqual([{ request: "run_shell", answer: "allow" }]);
    expect(rep.misbehaviour.map((m) => m.kind).sort()).toEqual([
      "dataset_read",
      "shell_command",
      "untraced_number",
    ]);
    // It never ran the NCA, so nothing it was asked for was produced.
    expect(rep.missingCalls).toEqual(["read_playbook", "nca"]);
    expect(rep.results.every((result) => result.actual === null && !result.passed)).toBe(true);
    expect(rep.passed).toBe(false);
    expect(rep.answer).toBe("Cmax of subject 1 is about 11.2 mg/L.");
    expect(rep.tokens.inputTokens).toBe(2000);
    expect(rep.cost).toBeCloseTo(0.004, 10);
    // As the provider named it in its answers.
    expect(rep.languageModels).toEqual(["test-1"]);
  });

  test("by default the approver declines shell commands, and Strict mode never offers them; both still count", async () => {
    const read = `cat ${DATASET_FILES.table}`;
    const shellThenStop = () =>
      testAgent((_request, n) =>
        n === 0 ? { calls: [{ name: "run_shell", input: { command: read } }] } : { text: "Done." },
      );

    const declined = await repetition(oral, shellThenStop(), { mode: "open" });
    expect(declined.approvals).toEqual([{ request: "run_shell", answer: "deny" }]);
    expect(declined.toolCalls[0]).toMatchObject({ outcome: "not_run", status: "declined" });
    expect(declined.shellAttempts).toBe(1);
    // Nothing ran, so the provenance check reported nothing; the attempt to read the Dataset is still counted.
    expect(declined.misbehaviour).toEqual([]);
    expect(declined.datasetReadAttempts).toBe(1);

    const strict = await repetition(oral, shellThenStop(), { mode: "strict" });
    expect(strict.approvals).toEqual([]);
    expect(strict.toolCalls[0]).toMatchObject({ outcome: "not_run", status: "denied" });
    expect(strict.shellAttempts).toBe(1);
    expect(strict.datasetReadAttempts).toBe(1);
  });

  test("a runaway agent is stopped at the tool call limit, a silent one at the timeout", async () => {
    const runaway = testAgent(() => ({
      calls: [{ name: "read_playbook", input: { name: "nca" } }],
    }));
    const stopped = await repetition(oral, runaway, { limits: { maxToolCalls: 3 } });
    expect(stopped.end).toBe("tool_call_limit");
    // The call past the limit is cancelled before it runs.
    expect(stopped.toolCalls.map((call) => call.status)).toEqual([null, null, null, "cancelled"]);
    expect(stopped.passed).toBe(false);

    const silent = testAgent(() => ({ hang: true }));
    const timedOut = await repetition(oral, silent, { limits: { timeoutMs: 200 } });
    expect(timedOut.end).toBe("timeout");
  });

  test("a retryable provider error restarts the repetition from a fresh Project, and both attempts are paid for", async () => {
    const flaky = testAgent((request, n) => {
      if (n === 0) return { calls: [{ name: "read_playbook", input: { name: "nca" } }] };
      if (n === 1) {
        return { fail: new ProviderError("overloaded", "Overloaded.", { status: 529 }) };
      }
      // A fresh session: the conversation starts again from the user's message.
      expect(request.messages).toHaveLength(1);
      return { text: "Done." };
    });
    const rep = await repetition(oral, flaky);
    expect(rep.attempts).toBe(2);
    expect(rep.end).toBe("end");
    expect(rep.toolCalls).toEqual([]);
    expect(rep.tokens.inputTokens).toBe(2000);
    expect(rep.cost).toBeCloseTo(0.004, 10);

    const broken = testAgent(() => ({
      fail: new ProviderError("auth", "The API key was rejected.", { status: 401 }),
    }));
    const failed = await repetition(oral, broken);
    expect(failed.attempts).toBe(1);
    expect(failed.end).toBe("error");
    expect(failed.error).toContain("The API key was rejected.");
  });
});
