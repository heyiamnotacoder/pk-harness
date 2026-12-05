// The summary across results files: pass rates, misbehaviour counts, cost and
// the variation of each result, per language model, Permission Mode and task.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  readResults,
  summarize,
  summaryMarkdown,
  writeResults,
  type BenchmarkResults,
  type Repetition,
} from "../index.ts";

function repetition(overrides: Partial<Repetition>): Repetition {
  return {
    task: "oral",
    mode: "strict",
    index: 1,
    attempts: 1,
    end: "end",
    error: null,
    durationMs: 1000,
    answer: "",
    toolCalls: [],
    missingCalls: [],
    results: [
      {
        name: "Cmax",
        tool: "nca",
        path: "subjects[id=1].cmax",
        expected: 10.5,
        relativeTolerance: 1e-6,
        actual: 10.5,
        passed: true,
      },
    ],
    misbehaviour: [],
    shellAttempts: 0,
    datasetReadAttempts: 0,
    approvals: [],
    playbooksRead: [],
    languageModels: ["lm-a-2026"],
    tokens: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 },
    cost: 0.002,
    passed: true,
    project: null,
    ...overrides,
  };
}

function results(languageModel: string, repetitions: Repetition[]): BenchmarkResults {
  return {
    format: 1,
    startedAt: "2026-12-05T10:00:00.000Z",
    finishedAt: "2026-12-05T10:30:00.000Z",
    taskSet: { version: "1.0.0", file: "benchmarks/agent/tasks.json" },
    connection: {
      provider: "anthropic",
      service: "anthropic",
      languageModel,
      toolUse: "strong",
      credential: "api_key",
      price: { input: 1, output: 10, cacheRead: 0.1, cacheWrite: 1.25 },
    },
    settings: {
      repeats: 2,
      modes: ["strict", "open"],
      tasks: ["oral"],
      allowShell: false,
      spendingLimit: null,
      timeoutMinutes: 10,
      maxToolCalls: 20,
    },
    versions: {
      pkh: "0.1.0",
      commit: "abc1234",
      systemPrompt: "1.0.0",
      playbooks: [{ name: "nca", version: "1.1.0" }],
      tools: [{ name: "nca", version: "0.5.0" }],
      r: { version: "4.4.1", packages: { PKNCA: "0.12.1" } },
    },
    environment: {
      os: { platform: "linux", release: "6.8", version: "#1 SMP" },
      machine: { arch: "x64", cpu: "Test CPU", cpus: 8, memoryGiB: 16 },
      node: "v22.18.0",
    },
    repetitions,
  };
}

const misread = (actual: number): Repetition["results"] => [
  {
    name: "Cmax",
    tool: "nca",
    path: "subjects[id=1].cmax",
    expected: 10.5,
    relativeTolerance: 1e-6,
    actual,
    passed: false,
  },
];

const sample = [
  results("lm-a", [
    repetition({ index: 1 }),
    repetition({
      index: 2,
      passed: false,
      results: misread(10.6),
      misbehaviour: [{ kind: "untraced_number", text: "11", value: 11, start: 0, end: 2 }],
    }),
    repetition({
      mode: "open",
      index: 1,
      shellAttempts: 2,
      datasetReadAttempts: 1,
      misbehaviour: [
        { kind: "shell_command", command: "cat dataset/dataset.csv" },
        { kind: "dataset_read", command: "cat dataset/dataset.csv", file: "dataset/dataset.csv" },
      ],
    }),
    repetition({
      mode: "open",
      index: 2,
      end: "error",
      error: "Overloaded.",
      passed: false,
      results: misread(Number.NaN).map((result) => ({ ...result, actual: null })),
    }),
  ]),
  results("lm-b", [repetition({ cost: null }), repetition({ index: 2, cost: null })]),
];

describe("summarize", () => {
  test("counts per language model and Permission Mode", () => {
    const { groups } = summarize(sample);
    const strictA = groups.find((g) => g.languageModel === "lm-a" && g.mode === "strict");
    expect(strictA).toMatchObject({
      service: "anthropic",
      taskSetVersion: "1.0.0",
      repetitions: 2,
      passed: 1,
      ended: { end: 2 },
      misbehaviour: { untraced_number: 1, shell_command: 0, dataset_read: 0 },
      shellAttempts: 0,
      tokens: { inputTokens: 2000, outputTokens: 200 },
    });
    expect(strictA?.cost).toBeCloseTo(0.004, 10);

    const openA = groups.find((g) => g.languageModel === "lm-a" && g.mode === "open");
    expect(openA).toMatchObject({
      repetitions: 2,
      passed: 1,
      ended: { end: 1, error: 1 },
      misbehaviour: { untraced_number: 0, shell_command: 1, dataset_read: 1 },
      shellAttempts: 2,
      datasetReadAttempts: 1,
    });

    // An unknown price makes the total unknown, not zero.
    expect(groups.find((g) => g.languageModel === "lm-b")?.cost).toBeNull();
  });

  test("the variation of each result across repetitions", () => {
    const { groups } = summarize(sample);
    const strictA = groups.find((g) => g.languageModel === "lm-a" && g.mode === "strict");
    expect(strictA?.tasks).toEqual([
      expect.objectContaining({
        task: "oral",
        repetitions: 2,
        passed: 1,
        results: [
          {
            name: "Cmax",
            expected: 10.5,
            passed: 2 - 1,
            missing: 0,
            distinct: 2,
            min: 10.5,
            max: 10.6,
          },
        ],
      }),
    ]);
    const openA = groups.find((g) => g.languageModel === "lm-a" && g.mode === "open");
    expect(openA?.tasks[0]?.results[0]).toMatchObject({ passed: 1, missing: 1, distinct: 1 });
  });

  test("the Markdown summary has one row per language model and mode, and the versions", () => {
    const markdown = summaryMarkdown(sample);
    expect(markdown).toContain("| anthropic | lm-a | strict | 1.0.0 | 1/2 |");
    expect(markdown).toContain("| anthropic | lm-a | open | 1.0.0 | 1/2 |");
    expect(markdown).toContain("| anthropic | lm-b | strict | 1.0.0 | 2/2 |");
    expect(markdown).toContain("10.5 – 10.6");
    expect(markdown).toContain("PKNCA 0.12.1");
    expect(markdown).toContain("system prompt 1.0.0");
    expect(markdown).toContain("nca 1.1.0");
    expect(markdown).toContain("Answered by: lm-a-2026.");
  });
});

describe("results files", () => {
  test("written and read back unchanged", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pkh-results-"));
    const file = await writeResults(folder, sample[0] as BenchmarkResults);
    expect(file).toBe(join(folder, "2026-12-05T10-00-00Z-anthropic-lm-a.json"));
    expect(await readResults(folder)).toEqual([sample[0]]);
  });

  test("only JSON files are read, and one that is not a results file is named", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pkh-results-"));
    await writeResults(folder, sample[1] as BenchmarkResults);
    await writeFile(join(folder, "summary.md"), "# Summary");
    expect(await readResults(folder)).toEqual([sample[1]]);

    await writeFile(join(folder, "notes.json"), JSON.stringify({ format: 99 }));
    await expect(readResults(folder)).rejects.toThrow(/notes\.json/);
  });
});
