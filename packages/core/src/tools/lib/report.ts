/**
 * The report Tool (D21, D38): the report of an nca Run (nca-report.ts), of a
 * simulate-regimen Run (simulation-report.ts) or of a fitted Model
 * (poppk-report.ts), in Markdown and as one self-contained
 * HTML file, with the Agent's narrative in the template's named sections.
 * Every number in it is a reference into a Run record, and narrative holding
 * a digit is refused, so numbers come only from Runs.
 */
import { z } from "zod";
import { fittedModelsIn, formatModelReference, modelReference } from "../../model/index.ts";
import {
  fillReport,
  narrativeSections,
  renderHtml,
  renderMarkdown,
  type Narrative,
} from "../../report/index.ts";
import { defineTool } from "../../tool/index.ts";
import { ncaReport } from "./nca-report.ts";
import { FITTING_TOOLS } from "./models.ts";
import { populationReport } from "./poppk-report.ts";
import { article, type NarrativeSection, type ReportBuild } from "./report-parts.ts";
import { simulateRegimen } from "./simulate-regimen.ts";
import { simulationReport } from "./simulation-report.ts";
import type { ToolContext } from "../../tool/index.ts";
import type { RunRecord } from "../../project/index.ts";

const runId = z.string().regex(/^[0-9]+$/, { error: "Give a Run id, such as 0003." });

const text = z.string().trim().min(1).max(5000);

/** The narrative sections, as the templates place them. */
const narrativeInput = z
  .object({
    summary: text
      .optional()
      .describe("At the top of every report: what the analysis found, in a few sentences."),
    modelBuilding: text
      .optional()
      .describe(
        "Population PK reports only, after the Model History: how the Model was arrived at and why it was chosen over the others tried.",
      ),
    diagnostics: text
      .optional()
      .describe(
        "Population PK reports only, after the Diagnostic Summary: what the diagnostics say of the Model, read as the model-building Playbook says.",
      ),
    discussion: text
      .optional()
      .describe(
        "Near the end of every report: limitations, open questions, and published sources that disagree, laid out for the user.",
      ),
  } satisfies Record<NarrativeSection, z.ZodType>)
  .strict();

const input = z
  .object({
    run: runId
      .optional()
      .describe("The id of the nca or simulate-regimen Run to report, such as 0003."),
    model: modelReference
      .optional()
      .describe(
        "A fitted Model to report in a Population PK report, such as 0007 or 0012/two-cmt.",
      ),
    diagnosis: runId
      .optional()
      .describe(
        "With model: the diagnose-model Run of that Model whose Diagnostic Summary and plots the report shows, normally its latest.",
      ),
    selection: runId
      .optional()
      .describe(
        "With model: the select-model Run that chose it as the Current Model, whose reason the report states.",
      ),
    narrative: narrativeInput
      .optional()
      .describe(
        "Your narrative, by section: words only. Every number in a report is filled in from Runs, so a section holding a digit is refused; refer to results without quoting them. Sections left out are left out of the report.",
      ),
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.run === undefined) === (value.model === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["model"],
        message: "Give run (an nca or simulate-regimen Run) or model (a fitted Model), not both.",
      });
    }
    for (const field of ["diagnosis", "selection"] as const) {
      if (value[field] !== undefined && value.model === undefined) {
        ctx.addIssue({ code: "custom", path: [field], message: `${field} goes with model.` });
      }
    }
  });

const output = z.object({
  /** The Run the report was built from: the nca or simulate-regimen Run, or the Run that fitted the Model. */
  source: z.object({ run: z.string(), tool: z.string(), toolVersion: z.string() }),
  /** A Population PK report's Model, as a Model reference. */
  model: modelReference.optional(),
  /** A Population PK report's diagnosis Run; null when it shows none. */
  diagnosis: z.string().nullable().optional(),
  /** A Population PK report's selection Run; null when it names none. */
  selection: z.string().nullable().optional(),
  /** The narrative sections it holds, when the Agent wrote any. */
  narrative: z.array(z.string()).optional(),
  /** Project-relative paths of what the report wrote, and of the figures it shows. */
  files: z.object({
    markdown: z.string(),
    html: z.string(),
    figures: z.array(z.string()),
  }),
  /** How many values the report filled in from Run records. */
  values: z.number().int(),
});

/** The output of the report Tool. */
export type ReportOutput = z.output<typeof output>;

export const report = defineTool({
  name: "report",
  description:
    "Build a report in Markdown and as one self-contained HTML file with its plots embedded. Give run for an nca Run's report (options, summary statistics, each subject's results, λz fits and flags, concentration–time plots drawn in R) or a simulate-regimen Run's (the Model and its fitting Run, settings, Regimens and Exposure Targets in words, PTA at each MIC, exposure percentiles, concentration percentile bands and PTA against MIC drawn in R; marked not for clinical use), or model for a fitted Model's Population PK report (the Model in words, its structure or Custom Model text, flagged; estimates with RSE and CI, variability and shrinkage, covariate effects, residual error, convergence; with diagnosis, the Diagnostic Summary and plots; the Model History path to it; with selection, why it was chosen). Add your narrative by section, in words only. Every number in a report is filled in from Run records, never typed. Written to reports/nca-<run>, reports/simulation-<run> or reports/poppk-<model>, .md and .html; building it again replaces them.",
  version: "0.3.0",
  input,
  output,
  async execute(input, context) {
    // The input's refinement gives exactly one of run and model.
    const build =
      input.model === undefined
        ? await runReport(input.run ?? "", context)
        : await populationReport(
            { model: input.model, diagnosis: input.diagnosis, selection: input.selection },
            context,
          );
    // Narrative is checked before any figure is drawn.
    const narrative: Narrative = input.narrative ?? {};
    const filled = fillReport(build.template, build.runs, narrative);
    const figures = await build.figures();
    const paths = { markdown: `${build.base}.md`, html: `${build.base}.html` };
    const sections = narrativeSections(build.template).filter(
      (section) => narrative[section] !== undefined,
    );
    return {
      output: {
        source: {
          run: build.source.id,
          tool: build.source.tool.name,
          toolVersion: build.source.tool.version,
        },
        ...(input.model === undefined
          ? {}
          : {
              model: input.model,
              diagnosis: input.diagnosis ?? null,
              selection: input.selection ?? null,
            }),
        ...(sections.length === 0 ? {} : { narrative: sections }),
        files: { ...paths, figures: [...figures.svg.keys()] },
        values: filled.values.length,
      },
      summary: `${build.name}: ${paths.html} and ${paths.markdown}`,
      files: [
        { path: paths.markdown, content: renderMarkdown(filled, { path: paths.markdown }) },
        { path: paths.html, content: renderHtml(filled, { figures: figures.svg }) },
        ...figures.files,
      ],
      datasetFingerprint: build.datasetFingerprint,
    };
  },
  // Where the report is, and which Runs it reports: no values (ADR-0002).
  agentView: (result) => result,
});

/** The report of each Tool whose Runs `run` reports, by the Tool's name. */
const RUN_REPORTS: Readonly<
  Record<string, (source: RunRecord, context: ToolContext) => Promise<ReportBuild>>
> = {
  nca: ncaReport,
  [simulateRegimen.name]: simulationReport,
};

/**
 * The report of a Run given by id, by its Tool's template. Refuses a Run of
 * another Tool (pointing a fit to model) and a failed Run.
 */
async function runReport(id: string, context: ToolContext): Promise<ReportBuild> {
  const source = await context.project.readRun(id);
  const tool = source.tool.name;
  const build = RUN_REPORTS[tool];
  if (build === undefined) {
    // A fitted Model is reported by its reference: a fit's Run id, or one of its Candidate Models.
    const example = FITTING_TOOLS.includes(tool)
      ? (fittedModelsIn(source).map((model) => formatModelReference(model.reference))[0] ??
        source.id)
      : null;
    const kinds = Object.keys(RUN_REPORTS).join(" and ");
    throw new Error(
      `Run ${source.id} is ${article(tool)} ${tool} Run, and run reports only ${kinds} Runs${example === null ? "." : `: report a fitted Model with model, such as ${example}.`}`,
    );
  }
  if (source.status !== "succeeded") {
    throw new Error(`Run ${source.id} failed, so it has no results to report.`);
  }
  return build(source, context);
}
