// `pkh simulate` in process: each Regimen's probability of target attainment
// as the user reads it on the command line.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunner, initProject, type Project } from "@pkh/core";
import { beforeEach, expect, inject, test } from "vitest";
import { runCli, type CliIo } from "../index.ts";

let project: Project;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-cli-simulate-")));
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

test("needs one JSON file holding an object, and numbers for its options", async () => {
  const none = terminal();
  expect(await runCli(["simulate"], none.io)).toBe(1);
  expect(none.err()).toMatch(/pkh simulate takes the simulation's JSON file/);
  await writeFile(join(project.root, "list.json"), "[1, 2]");
  const list = terminal();
  expect(await runCli(["simulate", "list.json"], list.io)).toBe(1);
  expect(list.err()).toMatch(/list.json must hold one JSON object/);
  const seed = terminal();
  expect(await runCli(["simulate", "list.json", "--seed", "x"], seed.io)).toBe(1);
  expect(seed.err()).toMatch(/--seed takes a whole number; got "x"/);
});

test.runIf(inject("fitAvailable"))(
  "prints each Regimen's PTA, its range across replicates and the exposure",
  async () => {
    // Ten subjects of a one-compartment IV bolus Model, CL about 2 L/h, V about 10 L.
    const rows = ["ID,TIME,DV,AMT"];
    const times = [0.5, 1, 2, 4, 8, 12, 24];
    for (let id = 1; id <= 10; id++) {
      const cl = 2 * (0.7 + (id % 5) * 0.15);
      const v = 10 * (0.8 + (id % 3) * 0.2);
      rows.push(`${String(id)},0,.,100`);
      times.forEach((t, i) => {
        const noise = 1 + 0.1 * Math.sin(id * 7 + i * 3);
        rows.push(
          `${String(id)},${String(t)},${((100 / v) * Math.exp((-cl / v) * t) * noise).toPrecision(6)},0`,
        );
      });
    }
    const file = join(await mkdtemp(join(tmpdir(), "pkh-cli-simulate-src-")), "data.csv");
    await writeFile(file, `${rows.join("\n")}\n`);
    const runner = createRunner();
    try {
      await runner.run(project, "import-dataset", {
        file,
        origin: "simulated",
        units: { TIME: "h", DV: "mg/L", AMT: "mg" },
        route: "iv-bolus",
      });
      const fit = await runner.run(project, "fit-model", {
        model: {
          format: 1,
          structure: { compartments: 1, elimination: "linear" },
          parameters: { CL: { variability: {} }, VC: { variability: {} } },
          residualError: { type: "proportional" },
        },
      });
      expect(fit.status, fit.error?.message).toBe("succeeded");
    } finally {
      await runner.close();
    }
    const regimen = { dose: { value: 100, unit: "mg" }, interval: { value: 12, unit: "h" } };
    await writeFile(
      join(project.root, "regimens.json"),
      JSON.stringify({
        model: "0002",
        regimens: [
          { name: "q12h", ...regimen },
          { name: "q12h-load", ...regimen, loadingDose: { value: 200, unit: "mg" } },
        ],
        duration: { value: 48, unit: "h" },
        targets: [
          {
            name: "auc-mic",
            metric: "auc-mic",
            window: "last-24h",
            mics: [
              { value: 0.5, unit: "mg/L" },
              { value: 1, unit: "mg/L" },
            ],
            minimumRatio: 100,
          },
        ],
        population: { subjects: 200 },
        uncertainty: { replicates: 10 },
      }),
    );
    const simulated = terminal();
    expect(await runCli(["simulate", "regimens.json", "--seed", "4"], simulated.io)).toBe(0);
    const out = simulated.out();
    expect(out).toMatch(
      /^Run 0003 simulate-regimen: Simulation of Model 0002, 200 subjects × 10 replicates/,
    );
    expect(out).toMatch(/200 subjects × 10 replicates, seed 4; the Model uses no covariates/);
    expect(out).toMatch(/q12h-load\s+4\s+100 mg every 12 h, first dose 200 mg/);
    expect(out).toMatch(/Target auc-mic: AUC\/MIC over the last 24 hours at least 100 h/);
    expect(out).toMatch(/Regimen\s+MIC\s+PTA\s+PTA 5th–95th\s+Exposure median \(5th–95th\)/);
    expect(out).toMatch(
      /q12h\s+0\.5 mg\/L\s+\d+\.\d%\s+\d+\.\d%–\d+\.\d%\s+AUC [\d.]+ \([\d.]+–[\d.]+\) h\*mg\/L/,
    );
    expect(out).toMatch(/Concentration percentiles over time: concentrations.csv \(time in h/);
  },
  180_000,
);
