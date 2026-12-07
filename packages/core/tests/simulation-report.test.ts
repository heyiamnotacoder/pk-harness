// The Regimen simulation report (M4-2, D21) through the Tool runner with real
// R: a simulate-regimen Run's report, where every number traces to the
// simulation or to the Run that fitted its Model; PTA at each MIC with its
// interval across replicates, exposure percentiles, the two plots drawn in R;
// the Agent's narrative; marked not for clinical use; and a report that
// repeats exactly.
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  type Project,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";
import { ORAL, simulate } from "./fit-model-fixtures.ts";
import { traceReport } from "./report-trace.ts";

const base = {
  format: 1,
  label: "base",
  structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
  parameters: { CL: { variability: {} }, VC: { variability: {} }, KA: {} },
  residualError: { type: "proportional" },
};

const NARRATIVE = {
  summary: "Twice-daily dosing reaches the AUC/MIC target more often than once-daily dosing.",
  discussion:
    "The Model was fitted to simulated data, so these results only illustrate the report.",
};

async function succeeded(run: Promise<RunRecord>): Promise<RunRecord> {
  const done = await run;
  expect(done.status, done.error?.message).toBe("succeeded");
  return done;
}

describe.runIf(inject("fitAvailable"))("the report of a simulate-regimen Run", () => {
  let runner: ToolRunner;
  let project: Project;
  let fit: RunRecord;
  let simulation: RunRecord;
  let report: RunRecord;
  let markdown: string;
  const paths = () => {
    const at = `reports/simulation-${simulation.id}`;
    return {
      markdown: `${at}.md`,
      html: `${at}.html`,
      bands: `${at}/concentrations.svg`,
      pta: `${at}/pta.svg`,
    };
  };
  const read = (path: string) => readFile(join(project.root, path), "utf8");

  beforeAll(async () => {
    const cache = await mkdtemp(join(tmpdir(), "pkh-model-cache-"));
    runner = createRunner({ r: { env: { ...process.env, PKH_MODEL_CACHE: cache } } });
    project = await initProject(await mkdtemp(join(tmpdir(), "pkh-simulation-report-")));
    await succeeded(
      runner.run(project, "import-dataset", {
        file: await simulate(ORAL),
        origin: "simulated",
        units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
        route: "extravascular",
      }),
    );
    fit = await succeeded(runner.run(project, "fit-model", { model: base }));
    simulation = await succeeded(
      runner.run(project, "simulate-regimen", {
        model: fit.id,
        regimens: [
          { name: "q24h", dose: { value: 200, unit: "mg" }, interval: { value: 24, unit: "h" } },
          { name: "q12h", dose: { value: 100, unit: "mg" }, interval: { value: 12, unit: "h" } },
        ],
        duration: { value: 3, unit: "d" },
        targets: [
          {
            name: "auc-mic",
            metric: "auc-mic",
            window: "last-24h",
            mics: [0.25, 0.5, 1].map((value) => ({ value, unit: "mg/L" })),
            minimumRatio: 100,
          },
          { name: "trough", metric: "cmin", minimum: { value: 0.5, unit: "mg/L" } },
        ],
        population: { subjects: 200 },
        uncertainty: { replicates: 10 },
      }),
    );
    report = await succeeded(
      runner.run(project, "report", { run: simulation.id, narrative: NARRATIVE }),
    );
    markdown = await read(paths().markdown);
  }, 600_000);

  afterAll(async () => {
    await runner.close();
  });

  test("is built as a Run that names the simulation and what it wrote", () => {
    expect(report.output).toEqual({
      source: {
        run: simulation.id,
        tool: "simulate-regimen",
        toolVersion: simulation.tool.version,
      },
      narrative: ["summary", "discussion"],
      files: {
        markdown: paths().markdown,
        html: paths().html,
        figures: [paths().bands, paths().pta],
      },
      values: expect.any(Number) as number,
    });
    expect(report.files).toEqual([paths().markdown, paths().html, paths().bands, paths().pta]);
    expect(report.summary).toBe(
      `Simulation report of Run ${simulation.id}: ${paths().html} and ${paths().markdown}`,
    );
  });

  test("every number traces to the simulation or to the fit of its Model", async () => {
    const traced = await traceReport(project, await read(paths().html));
    expect(traced.runs).toEqual([fit.id, simulation.id]);
    expect(traced.values).toBeGreaterThan(50);
  });

  test("states the Model, the Regimens, PTA at each MIC with its interval, and exposure", () => {
    expect(markdown).toMatch(/^# Regimen simulation report: base\n/);
    expect(markdown).toContain("Not for clinical use.");
    expect(markdown).toContain(`Fitted by fit-model version ${fit.tool.version} in Run ${fit.id}`);
    expect(markdown).toMatch(/Parameter uncertainty: 10 replicate trials/);
    expect(markdown).toMatch(/\| MIC \(mg\/L\) \| q24h \| q12h \|/);
    // A PTA with the fifth to ninety-fifth percentile of the replicates' PTA.
    expect(markdown).toMatch(
      /\| 0\.25 \| [0-9.]+ \([0-9.]+ to [0-9.]+\) \| [0-9.]+ \([0-9.]+ to [0-9.]+\) \|/,
    );
    expect(markdown).toMatch(/\| q12h \| trough \| Cmin \(mg\/L\) \|( [0-9.]+ \|){5}/);
    expect(markdown).toContain(`## Summary\n\n*Written by the Agent.*\n\n${NARRATIVE.summary}`);
    expect(markdown).toContain(NARRATIVE.discussion);
  });

  test("embeds the concentration bands and PTA against MIC drawn in R", async () => {
    const bands = await read(paths().bands);
    const pta = await read(paths().pta);
    expect(bands).toMatch(/^<svg /);
    expect(bands.match(/<polygon /g)).toHaveLength(4);
    expect(pta).toContain(">auc-mic</text>");
    expect(pta).toContain(">q24h</text>");
    expect(pta).toContain(">MIC (mg/L)</text>");
    expect(await read(paths().html)).toContain(
      `data:image/svg+xml;base64,${Buffer.from(pta, "utf8").toString("base64")}`,
    );
  });

  test("refuses a Run of another Tool", async () => {
    const other = await runner.run(project, "report", { run: fit.id });
    expect(other.error?.message).toBe(
      `Run ${fit.id} is a fit-model Run, and run reports only nca and simulate-regimen Runs: report a fitted Model with model, such as ${fit.id}.`,
    );
  });

  test("repeats exactly", async () => {
    const rerun = await runner.rerun(project, report.id);
    expect(rerun.differences).toEqual([]);
    expect(rerun.matches).toBe(true);
  });
});
