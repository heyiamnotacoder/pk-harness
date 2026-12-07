// The Population PK report (M3-6, D21, D38) through the Tool runner with real
// R: a Candidate Model's report with its diagnosis, its Model History path
// and the selection that chose it, where every number traces to a Run; a
// Custom Model's report, flagged; the Agent's narrative, refused when it holds
// a digit; and a report that repeats exactly.
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  tools,
  type DiagnoseModelOutput,
  type Project,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";
import { FIT_TIMEOUT_MS, ORAL, simulate } from "./fit-model-fixtures.ts";
import { traceReport } from "./report-trace.ts";

const cache = await mkdtemp(join(tmpdir(), "pkh-model-cache-"));
let runner: ToolRunner;
beforeAll(() => {
  runner = createRunner({ r: { env: { ...process.env, PKH_MODEL_CACHE: cache } } });
});
afterAll(async () => {
  await runner.close();
});

const base = {
  format: 1,
  label: "base",
  structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
  parameters: { CL: { variability: {} }, VC: { variability: {} }, KA: {} },
  residualError: { type: "proportional" },
};

const withWeight = {
  ...base,
  label: "weight on CL",
  covariates: [{ parameter: "CL", column: "WT", form: "power" }],
};

const combined = { ...base, label: "combined error", residualError: { type: "combined" } };

/** The base Model written in nlmixr2's own language. */
const CUSTOM_MODEL = `function() {
  ini({
    tka <- log(1); label("Absorption rate constant (1/h)")
    tcl <- log(4)
    tv <- log(40)
    eta.cl ~ 0.1
    eta.v ~ 0.1
    prop.sd <- c(0, 0.2)
  })
  model({
    ka <- exp(tka)
    cl <- exp(tcl + eta.cl)
    v <- exp(tv + eta.v)
    d/dt(depot) <- -ka * depot
    d/dt(central) <- ka * depot - cl / v * central
    cp <- central / v
    cp ~ prop(prop.sd)
  })
}`;

const NARRATIVE = {
  summary:
    "A one-compartment Model with first-order absorption describes the data. Body weight explains part of the variability in clearance.",
  modelBuilding:
    "The base Model came first; weight on clearance and a combined residual error were then tried side by side, and the weight Model was chosen.",
  diagnostics: "The residuals show no trend against time or the population prediction.",
  discussion: "The Dataset is simulated, so the Model's structure is known to be right.",
};

async function succeeded(run: Promise<RunRecord>): Promise<RunRecord> {
  const done = await run;
  expect(done.status, done.error?.message).toBe("succeeded");
  return done;
}

const read = (project: Project, path: string) => readFile(join(project.root, path), "utf8");

describe.runIf(inject("fitAvailable"))(
  "the Population PK report",
  { timeout: FIT_TIMEOUT_MS },
  () => {
    let project: Project;
    let fit: RunRecord;
    let candidates: RunRecord;
    let diagnosis: RunRecord;
    let selection: RunRecord;
    let report: RunRecord;
    let custom: RunRecord;
    let customReport: RunRecord;
    const model = () => `${candidates.id}/wt-cl`;
    const paths = () => {
      const base = `reports/poppk-${candidates.id}-wt-cl`;
      return { markdown: `${base}.md`, html: `${base}.html` };
    };

    beforeAll(async () => {
      project = await initProject(await mkdtemp(join(tmpdir(), "pkh-poppk-report-")));
      await succeeded(
        runner.run(project, "import-dataset", {
          file: await simulate(ORAL),
          origin: "simulated",
          units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
          route: "extravascular",
        }),
      );
      fit = await succeeded(runner.run(project, "fit-model", { model: base }));
      candidates = await succeeded(
        runner.run(project, "fit-models", {
          candidates: [
            { name: "wt-cl", model: withWeight },
            { name: "combined", model: combined },
          ],
          basedOn: fit.id,
        }),
      );
      diagnosis = await succeeded(
        runner.run(project, "diagnose-model", { model: model(), vpc: { simulations: 100 } }),
      );
      selection = await succeeded(
        runner.run(project, "select-model", {
          model: model(),
          reason: "Weight on clearance lowers the objective function significantly.",
        }),
      );
      report = await succeeded(
        runner.run(project, "report", {
          model: model(),
          diagnosis: diagnosis.id,
          selection: selection.id,
          narrative: NARRATIVE,
        }),
      );
      custom = await succeeded(
        runner.run(project, "fit-custom-model", { model: CUSTOM_MODEL, label: "one-cmt" }),
      );
      customReport = await succeeded(runner.run(project, "report", { model: custom.id }));
    }, 600_000);

    test("is built as a Run that names the Model, its diagnosis and selection, and what it wrote", () => {
      const figures = (diagnosis.output as DiagnoseModelOutput).plots.map(
        (plot) => `runs/${diagnosis.id}/${plot.svg}`,
      );
      expect(figures.length).toBeGreaterThan(3);
      expect(report.output).toEqual({
        source: { run: candidates.id, tool: "fit-models", toolVersion: candidates.tool.version },
        model: model(),
        diagnosis: diagnosis.id,
        selection: selection.id,
        narrative: ["summary", "diagnostics", "modelBuilding", "discussion"],
        files: { ...paths(), figures },
        values: expect.any(Number) as number,
      });
      expect(report.files).toEqual([paths().markdown, paths().html]);
      expect(report.summary).toBe(
        `Population PK report of Model ${model()}: ${paths().html} and ${paths().markdown}`,
      );
      // The Agent learns where the report is, not what it says.
      expect(tools.get("report")?.agentView(report.output)).toEqual(report.output);
    });

    test("every number traces to a Run: the fit, its basis, the diagnosis and the selection", async () => {
      const traced = await traceReport(project, await read(project, paths().html));
      expect(traced.runs).toEqual([fit.id, candidates.id, diagnosis.id, selection.id]);
      expect(traced.values).toBe((report.output as { values: number }).values);
      expect(traced.values).toBeGreaterThan(150);
    });

    test("states the Model, its estimates, variability, covariate effect and residual error", async () => {
      const markdown = await read(project, paths().markdown);
      expect(markdown).toMatch(/^# Population PK report: weight on CL\n/);
      expect(markdown).toContain(
        `Candidate Model wt-cl of Run ${candidates.id}, fitted by fit-models version ${candidates.tool.version}`,
      );
      expect(markdown).toContain(
        "One-compartment Model with first-order absorption and linear elimination",
      );
      expect(markdown).toContain("- Estimation: focei");
      expect(markdown).toMatch(
        /\| Parameter \| Estimate \| Unit \| RSE \(%\) \| CI lower \| CI upper \|/,
      );
      expect(markdown).toMatch(/\| CL \| [0-9.]+ \| L\/h \|/);
      expect(markdown).toMatch(/\| CL \| WT \| power \| [0-9.]+ \|/);
      expect(markdown).toMatch(/\| VC \| [0-9.]+ \| -?[0-9.]+ \|/);
      expect(markdown).toMatch(/- Proportional: [0-9.]+/);
      expect(markdown).not.toContain("Custom Model");
    });

    test("states the Diagnostic Summary and embeds the diagnosis's plots", async () => {
      const markdown = await read(project, paths().markdown);
      const html = await read(project, paths().html);
      const { summary } = diagnosis.output as DiagnoseModelOutput;
      expect(markdown).toContain(`Diagnosis Run ${diagnosis.id}`);
      expect(markdown).toContain(`NPDE global p-value`);
      expect(markdown).toContain(`- Simulations: ${String(summary.vpc.simulations)}`);
      for (const plot of (diagnosis.output as DiagnoseModelOutput).plots) {
        const svg = await read(project, `runs/${diagnosis.id}/${plot.svg}`);
        expect(html).toContain(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
        expect(markdown).toContain(`](../runs/${diagnosis.id}/${plot.svg})`);
      }
      expect(html).not.toMatch(/(src|href)="(https?:)?\/\//);
    });

    test("traces the Model History path to the Model and why it was chosen", async () => {
      const markdown = await read(project, paths().markdown);
      const history = markdown.slice(markdown.indexOf("## Model History"));
      expect(history).toMatch(
        new RegExp(
          `- ${fit.id}: base[^\\n]*\\n- ${candidates.id}/wt-cl: weight on CL[^\\n]*derived from ${fit.id}`,
        ),
      );
      expect(history).toContain(
        `Chosen as the Current Model in Run ${selection.id}: Weight on clearance lowers the objective function significantly.`,
      );
    });

    test("holds the Agent's narrative in its named sections, marked as the Agent's", async () => {
      const markdown = await read(project, paths().markdown);
      expect(markdown).toContain(`## Summary\n\n*Written by the Agent.*\n\n${NARRATIVE.summary}`);
      expect(markdown).toContain(NARRATIVE.modelBuilding);
      expect(markdown).toContain(NARRATIVE.diagnostics);
      expect(markdown).toContain(NARRATIVE.discussion);
    });

    test("flags a Custom Model, shows its text and says it was not diagnosed", async () => {
      const base = `reports/poppk-${custom.id}`;
      expect(customReport.output).toMatchObject({
        model: custom.id,
        diagnosis: null,
        selection: null,
        files: { markdown: `${base}.md`, html: `${base}.html`, figures: [] },
      });
      const markdown = await read(project, `${base}.md`);
      expect(markdown).toMatch(/^# Population PK report of a Custom Model: one-cmt\n/);
      expect(markdown).toContain("## Custom Model");
      expect(markdown).toContain(`\`\`\`\n${CUSTOM_MODEL}\n\`\`\``);
      expect(markdown).toMatch(
        /\| tka \| Absorption rate constant \(1\/h\) \| [-0-9.]+ \| [0-9.]+ \|/,
      );
      expect(markdown).toContain("pk-harness cannot diagnose Custom Models yet");
      const traced = await traceReport(project, await read(project, `${base}.html`));
      expect(traced.runs).toEqual([custom.id]);
    });

    test("refuses narrative holding a digit, and a fit reported as an NCA", async () => {
      const digit = await runner.run(project, "report", {
        model: custom.id,
        narrative: { summary: "Clearance is 4.9 L/h." },
      });
      expect(digit.status).toBe("failed");
      expect(digit.error?.message).toMatch(/narrative section summary holds a digit/i);

      const nca = await runner.run(project, "report", { run: fit.id });
      expect(nca.status).toBe("failed");
      expect(nca.error?.message).toBe(
        `Run ${fit.id} is a fit-model Run, and run reports only nca and simulate-regimen Runs: report a fitted Model with model, such as ${fit.id}.`,
      );
    });

    test("refuses a diagnosis or selection of another Model", async () => {
      const otherDiagnosis = await runner.run(project, "report", {
        model: fit.id,
        diagnosis: diagnosis.id,
      });
      expect(otherDiagnosis.status).toBe("failed");
      expect(otherDiagnosis.error?.message).toBe(
        `Run ${diagnosis.id} diagnosed Model ${model()}, not Model ${fit.id}.`,
      );
      const otherSelection = await runner.run(project, "report", {
        model: fit.id,
        selection: selection.id,
      });
      expect(otherSelection.error?.message).toBe(
        `Run ${selection.id} chose Model ${model()}, not Model ${fit.id}.`,
      );
      const notDiagnosis = await runner.run(project, "report", {
        model: fit.id,
        diagnosis: fit.id,
      });
      expect(notDiagnosis.error?.message).toBe(
        `Run ${fit.id} is a fit-model Run, not a diagnose-model Run.`,
      );
    });

    test("repeats exactly", async () => {
      const rerun = await runner.rerun(project, report.id);
      expect(rerun.differences).toEqual([]);
      expect(rerun.matches).toBe(true);
    });
  },
);
