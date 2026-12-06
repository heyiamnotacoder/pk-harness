// `pkh diagnose` in process: a fitted Model's Diagnostic Summary as the user
// reads it on the command line.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunner, initProject, type Project } from "@pkh/core";
import { beforeEach, expect, inject, test } from "vitest";
import { runCli, type CliIo } from "../index.ts";

let project: Project;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-cli-diagnose-")));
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

test("needs one Model and numbers for its options", async () => {
  const none = terminal();
  expect(await runCli(["diagnose"], none.io)).toBe(1);
  expect(none.err()).toMatch(/pkh diagnose takes one Model/);
  const wrong = terminal();
  expect(await runCli(["diagnose", "0002", "--breaks", "1,x"], wrong.io)).toBe(1);
  expect(wrong.err()).toMatch(/--breaks takes a number; got "x"/);
});

test.runIf(inject("fitAvailable"))(
  "prints the residuals, NPDE, shrinkage, prediction errors, VPC table and plots",
  async () => {
    // Twelve subjects of a one-compartment IV bolus Model, CL 2 L/h and V 10 L,
    // with spread from weight-like factors and ±10% residual error.
    const rows = ["ID,TIME,DV,AMT"];
    const times = [0.5, 1, 2, 4, 8, 12, 24];
    for (let id = 1; id <= 12; id++) {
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
    const file = join(await mkdtemp(join(tmpdir(), "pkh-cli-diagnose-src-")), "data.csv");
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
    const diagnosed = terminal();
    expect(
      await runCli(["diagnose", "0002", "--simulations", "100", "--seed", "3"], diagnosed.io),
    ).toBe(0);
    const out = diagnosed.out();
    expect(out).toMatch(/^Run 0003 diagnose-model: Diagnosis of Model 0002/);
    expect(out).toMatch(/CWRES: mean .*, SD .*, .*% beyond ±2/);
    expect(out).toMatch(/NPDE: mean .* global p /);
    expect(out).toMatch(/Shrinkage: η CL .*%, η VC .*%, ε .*%/);
    expect(out).toMatch(/VPC \(100 simulations, seed 3\)/);
    expect(out).toMatch(/Time \(h\)\s+Observations\s+Outside\s+5th\s+50th\s+95th/);
    expect(out).toMatch(/Plots in runs\/0003\/: observed-vs-predicted.svg, residuals.svg/);
  },
  180_000,
);
