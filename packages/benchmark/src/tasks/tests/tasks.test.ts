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

/** A Model-building task: its expected result is the expert's Final Model. */
const modelTask = {
  ...task,
  id: "weight",
  dataset: { ...task.dataset, route: "extravascular" },
  prompt: "Build a Model.",
  expected: {
    calls: [
      { name: "fit-model", input: { model: {} }, required: false },
      { name: "select-model", input: { model: "0002", reason: "The expert's choice." } },
    ],
    results: [],
    model: {
      source: "The Model the Dataset was simulated from.",
      structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
      variability: ["CL", "VC"],
      covariates: [{ parameter: "CL", column: "WT", form: "power" }],
      residualError: "proportional",
      estimates: [
        { parameter: "CL", value: 4, unit: "L/h" },
        { parameter: "KA", value: 1, unit: "1/h", relativeTolerance: 0.25 },
      ],
    },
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

  test("reads a Model-building task's expected Model, with its defaults", async () => {
    const set = await loadTaskSet(await taskFile({ version: "1.1.0", tasks: [modelTask] }));
    const [read] = set.tasks;
    expect(read?.dataset.route).toBe("extravascular");
    // Every call is required unless the task says otherwise.
    expect(read?.expected.calls.map((call) => call.required)).toEqual([false, true]);
    expect(read?.expected.model?.structure.lag).toBe(false);
    // An estimate's tolerance left out is 10 %, relative.
    expect(read?.expected.model?.estimates.map((e) => e.relativeTolerance)).toEqual([0.1, 0.25]);
  });

  test("a Model-building task may accept variations of the expert's Model, with their defaults", async () => {
    const accepted = { aic: 373, observations: 132, lag: true };
    const model = {
      ...modelTask.expected.model,
      estimates: [{ parameter: "MAT", value: 0.63, unit: "h" }],
      accepted,
    };
    const set = await loadTaskSet(
      await taskFile({
        version: "1.3.0",
        tasks: [{ ...modelTask, expected: { ...modelTask.expected, model } }],
      }),
    );
    // Within 2, two Models' AICs give them about the same support.
    expect(set.tasks[0]?.expected.model?.accepted).toEqual({
      aic: 373,
      observations: 132,
      aicMargin: 2,
      lag: true,
      residualErrors: [],
    });

    const problems = async (changed: Record<string, unknown>) => {
      const file = await taskFile({
        version: "1.3.0",
        tasks: [
          {
            ...modelTask,
            expected: { ...modelTask.expected, model: { ...model, ...changed } },
          },
        ],
      });
      const error = await loadTaskSet(file).catch((caught: unknown) => caught);
      return (error as TaskSetError).problems;
    };
    expect(await problems({ accepted: { ...accepted, residualErrors: ["proportional"] } })).toEqual(
      [expect.stringContaining("the expert's own residual error")],
    );
    expect(await problems({ estimates: [{ parameter: "KA", value: 1.59, unit: "1/h" }] })).toEqual([
      expect.stringContaining("compare the absorption as MAT, not KA"),
    ]);
    expect(await problems({ structure: { compartments: 1, elimination: "linear" } })).toEqual([
      expect.stringContaining("absorption lag"),
      expect.stringContaining("MAT"),
    ]);
  });

  test("a Model-building task needs a select-model call, since its Final Model is the Current Model", async () => {
    const calls = modelTask.expected.calls.slice(0, 1);
    const file = await taskFile({
      version: "1.1.0",
      tasks: [{ ...modelTask, expected: { ...modelTask.expected, calls } }],
    });
    await expect(loadTaskSet(file)).rejects.toThrow(/weight: .*need a select-model call/);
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
