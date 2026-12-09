// `pkh dose` in process: one patient's Dosing Range as the user reads it,
// the label first, recorded as the same Run the individualize-dose Tool makes.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunner, initProject, type Project } from "@pkh/core";
import { beforeEach, expect, inject, test } from "vitest";
import { runCli, type CliIo } from "../index.ts";

let project: Project;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-cli-dose-")));
});

function terminal() {
  let out = "";
  let err = "";
  const io: CliIo = {
    cwd: project.root,
    stdout: (text) => (out += text),
    stderr: (text) => (err += text),
  };
  return { io, out: () => out, err: () => err };
}

const request = {
  drug: "vancomycin",
  models: ["buelga-2005"],
  patient: {
    inputs: {
      age: { value: 62, unit: "y" },
      sex: "female",
      weight: { value: 68, unit: "kg" },
      serumCreatinine: { value: 88, unit: "umol/L" },
    },
  },
  intervals: [{ value: 12, unit: "h" }],
};

test("takes one JSON file holding an object", async () => {
  const none = terminal();
  expect(await runCli(["dose"], none.io)).toBe(1);
  expect(none.err()).toMatch(/pkh dose takes the patient's JSON file/);
  await writeFile(join(project.root, "list.json"), "[1]");
  const list = terminal();
  expect(await runCli(["dose", "list.json"], list.io)).toBe(1);
  expect(list.err()).toMatch(/list.json must hold one JSON object/);
});

test.runIf(inject("fitAvailable"))(
  "prints the label first, and makes the same Run as the Tool",
  { timeout: 120_000 },
  async () => {
    await writeFile(join(project.root, "patient.json"), JSON.stringify(request));
    const cli = terminal();
    expect(await runCli(["dose", "patient.json"], cli.io), cli.err()).toBe(0);
    expect(cli.out()).toMatch(/^Not for clinical use\.\n/);
    expect(cli.out()).toMatch(/Every 12 h: Dosing Range/);

    const runner = createRunner();
    try {
      await runner.run(project, "individualize-dose", request);
    } finally {
      await runner.close();
    }
    const [fromCli, fromTool] = await project.listRuns();
    expect(fromCli?.input).toEqual(fromTool?.input);
    expect(fromCli?.output).toEqual(fromTool?.output);
  },
);
