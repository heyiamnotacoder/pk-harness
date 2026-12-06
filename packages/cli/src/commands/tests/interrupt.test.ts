// Ctrl-C during a one-shot command cancels its Run, which stops R and every
// worker it started, rather than leaving R running after pk-harness exits.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject } from "@pkh/core";
import { expect, inject, test } from "vitest";
import { runCli, type CliIo } from "../index.ts";

test.runIf(inject("rAvailable"))("the first Ctrl-C cancels the running Tool", async () => {
  const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-cli-interrupt-")));
  const file = join(project.root, "data.csv");
  await writeFile(file, "ID,TIME,DV,AMT\n1,0,.,100\n1,1,5.2,0\n1,4,3.1,0\n");
  let err = "";
  const io: CliIo = {
    cwd: project.root,
    stdout: () => undefined,
    stderr: (text) => (err += text),
  };
  const units = ["--unit", "TIME=h", "--unit", "DV=mg/L", "--unit", "AMT=mg"];
  expect(await runCli(["import", file, "--origin", "simulated", ...units, "-y"], io)).toBe(0);

  let listening = false;
  const interrupted: CliIo = {
    ...io,
    // The user presses Ctrl-C as soon as the command listens for it.
    onInterrupt: (cancel) => {
      listening = true;
      cancel();
      return () => (listening = false);
    },
  };
  err = "";
  expect(await runCli(["profile"], interrupted)).toBe(1);
  expect(err).toMatch(/^Cancelling…\n/);
  expect(err).toMatch(/profile-dataset failed:\n.*cancelled/);
  expect(listening).toBe(false);
});
