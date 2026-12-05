// The task set format: parsing with every problem listed, and reading a
// result out of a Run's output by its path.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { loadTaskSet, TaskSetError, valueAt } from "../index.ts";

const task = {
  id: "oral",
  description: "A single oral dose.",
  dataset: { file: "data.csv", origin: "public", units: { TIME: "h", DV: "mg/L", AMT: "mg" } },
  prompt: "Run an NCA.",
  expected: {
    calls: [{ name: "nca", input: { route: "extravascular" } }],
    results: [
      { name: "Route", tool: "nca", path: "route", value: "extravascular", source: "The prompt." },
      {
        name: "Cmax of subject 1",
        tool: "nca",
        path: "subjects[id=1].cmax",
        value: 10.5,
        source: "Read off the data.",
      },
    ],
  },
};

async function taskFile(content: unknown): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "pkh-tasks-"));
  await writeFile(join(folder, "data.csv"), "ID,TIME,DV,AMT,EVID,MDV\n");
  const file = join(folder, "tasks.json");
  await writeFile(file, typeof content === "string" ? content : JSON.stringify(content));
  return file;
}

describe("loadTaskSet", () => {
  test("reads tasks, with Dataset files resolved next to the task file", async () => {
    const file = await taskFile({ version: "1.0.0", tasks: [task] });
    const set = await loadTaskSet(file);
    expect(set.version).toBe("1.0.0");
    expect(set.tasks.map((t) => t.id)).toEqual(["oral"]);
    expect(set.tasks[0]?.dataset.file).toBe(join(file, "..", "data.csv"));
    // A tolerance left out is 1e-6, relative.
    expect(set.tasks[0]?.expected.results[1]?.relativeTolerance).toBe(1e-6);
  });

  test("lists every problem at once", async () => {
    const file = await taskFile({
      version: "1.0",
      tasks: [
        task,
        {
          ...task,
          dataset: { ...task.dataset, file: "missing.csv" },
          expected: {
            calls: [],
            results: [{ ...task.expected.results[0], tool: "fit-model", path: "a[b]" }],
          },
        },
      ],
    });
    const error = await loadTaskSet(file).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TaskSetError);
    const { problems } = error as TaskSetError;
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("version"),
        expect.stringContaining('task "oral" is listed twice'),
        expect.stringContaining("missing.csv"),
        expect.stringContaining('"fit-model" is not one of the expected calls'),
        expect.stringContaining('"a[b]"'),
      ]),
    );
    expect(problems).toHaveLength(5);
  });

  test("a file that is not JSON says so", async () => {
    const file = await taskFile("{ tasks: ");
    await expect(loadTaskSet(file)).rejects.toThrow(/not valid JSON/);
  });
});

describe("valueAt", () => {
  const output = {
    route: "iv-bolus",
    blqRule: { name: "all-zero" },
    subjects: [
      { id: 1, cmax: 10.5, halfLife: null },
      { id: 2, cmax: 8.33, halfLife: 6.66 },
    ],
  };

  test.each([
    ["route", "iv-bolus"],
    ["blqRule.name", "all-zero"],
    ["subjects[id=2].cmax", 8.33],
    ["subjects[id=1].halfLife", null],
    ["subjects[id=3].cmax", undefined],
    ["subjects.cmax", undefined],
    ["missing.deeper", undefined],
  ])("%s", (path, expected) => {
    expect(valueAt(output, path)).toBe(expected);
  });
});
