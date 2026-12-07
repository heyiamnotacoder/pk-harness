// `pkh report` in process: what it takes, for an nca or simulate-regimen Run and for a fitted Model.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, type Project } from "@pkh/core";
import { beforeEach, expect, test } from "vitest";
import { runCli, type CliIo } from "../index.ts";

let project: Project;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-cli-report-")));
});

function terminal() {
  let err = "";
  const io: CliIo = { cwd: project.root, stdout: () => undefined, stderr: (text) => (err += text) };
  return { io, err: () => err };
}

test("takes an nca Run or a fitted Model", async () => {
  const none = terminal();
  expect(await runCli(["report"], none.io)).toBe(1);
  expect(none.err()).toMatch(
    /pkh report takes the id of an nca or simulate-regimen Run.*or a fitted Model with --model/,
  );

  const both = terminal();
  expect(await runCli(["report", "0002", "--model", "0003"], both.io)).toBe(1);
  expect(both.err()).toMatch(
    /Give run \(an nca or simulate-regimen Run\) or model \(a fitted Model\), not both/,
  );

  const stray = terminal();
  expect(await runCli(["report", "0002", "--diagnosis", "0004"], stray.io)).toBe(1);
  expect(stray.err()).toMatch(/diagnosis goes with model/);
});

test("reads narrative from a JSON file", async () => {
  const missing = terminal();
  expect(await runCli(["report", "0002", "--narrative", "nope.json"], missing.io)).toBe(1);
  expect(missing.err()).toMatch(/Cannot read nope\.json: give a JSON file of narrative by section/);

  await writeFile(join(project.root, "narrative.json"), '{"summary": "Words.", "extra": "x"}');
  const unknown = terminal();
  expect(await runCli(["report", "0002", "--narrative", "narrative.json"], unknown.io)).toBe(1);
  expect(unknown.err()).toMatch(/extra/);
});
