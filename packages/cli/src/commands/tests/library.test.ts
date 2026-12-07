// `pkh library` in process: the Published Model library as the user reads it,
// recorded as the same Run the published-models Tool makes.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunner, initProject, type Project } from "@pkh/core";
import { beforeEach, expect, test } from "vitest";
import { runCli, type CliIo } from "../index.ts";

let project: Project;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-cli-library-")));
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

test("takes at most one drug, and --reproduce only with one", async () => {
  const two = terminal();
  expect(await runCli(["library", "vancomycin", "gentamicin"], two.io)).toBe(1);
  expect(two.err()).toMatch(/at most one drug/);
  const reproduce = terminal();
  expect(await runCli(["library", "--reproduce"], reproduce.io)).toBe(1);
  expect(reproduce.err()).toMatch(/--reproduce needs a drug/);
});

test("prints a drug's targets and Models, as the same Run the Tool makes", async () => {
  const cli = terminal();
  expect(await runCli(["library", "vancomycin"], cli.io), cli.err()).toBe(0);
  expect(cli.out()).toMatch(/AUC/);
  expect(cli.out()).toMatch(/buelga-2005/);
  expect(cli.out()).toMatch(/Not for clinical use/);

  const runner = createRunner();
  try {
    await runner.run(project, "published-models", { drug: "vancomycin" });
  } finally {
    await runner.close();
  }
  const [fromCli, fromTool] = await project.listRuns();
  expect(fromCli?.tool).toEqual(fromTool?.tool);
  expect(fromCli?.input).toEqual(fromTool?.input);
  expect(fromCli?.output).toEqual(fromTool?.output);
  expect(fromCli?.versions.r).toBeNull();
});
