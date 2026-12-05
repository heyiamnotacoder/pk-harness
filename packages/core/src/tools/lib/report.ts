import { z } from "zod";
import { PROJECT_LAYOUT, type Project, type RunRecord } from "../../project/index.ts";
import { fillReport, renderHtml, renderMarkdown } from "../../report/index.ts";
import { defineTool } from "../../tool/index.ts";
import { ncaOutput } from "./nca.ts";
import { ncaReportTemplate } from "./nca-report.ts";
import { readProjectDataset } from "./project-dataset.ts";

/** The Dataset columns the report's plots need, with BLQ where the Dataset has it. */
const PLOT_COLUMNS = ["ID", "TIME", "DV", "EVID", "MDV"] as const;

const input = z
  .object({
    run: z
      .string()
      .regex(/^[0-9]+$/, { error: "Give a Run id, such as 0003." })
      .optional()
      .describe(
        "The id of the nca Run to report, such as 0003. Default: the Project's latest nca Run that succeeded.",
      ),
  })
  .strict();

const output = z.object({
  /** The Run the report was built from. */
  source: z.object({ run: z.string(), tool: z.string(), toolVersion: z.string() }),
  /** Project-relative paths of what the report wrote. */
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

/** The Run to report: the one asked for, or the latest nca Run that succeeded. */
async function sourceRun(project: Project, id: string | undefined): Promise<RunRecord> {
  if (id !== undefined) return project.readRun(id);
  const latest = (await project.listRuns())
    .filter((run) => run.tool.name === "nca" && run.status === "succeeded")
    .at(-1);
  if (latest === undefined) {
    throw new Error("This Project has no NCA Run to report yet. Run NCA first with `pkh nca`.");
  }
  return latest;
}

export const report = defineTool({
  name: "report",
  description:
    "Build the report of an nca Run, in Markdown and as one self-contained HTML file with its plots embedded (individual and mean concentration–time plots on linear and logarithmic axes, drawn in R). The report states the Run's options (regimen, route, AUC method, λz selection, BLQ rule, fit criteria), the summary statistics, each subject's results, the λz fits and fit-quality flags, the software versions and the Dataset fingerprint. Every number in it is filled in from the Run's record, never typed. Written to reports/nca-<run>.md and .html; building it again replaces them. Default: the latest nca Run that succeeded.",
  version: "0.1.0",
  input,
  output,
  async execute(input, { project, r, signal }) {
    const source = await sourceRun(project, input.run);
    if (source.tool.name !== "nca") {
      throw new Error(
        `Run ${source.id} is an ${source.tool.name} Run; reports exist for nca Runs only so far.`,
      );
    }
    if (source.status !== "succeeded") {
      throw new Error(`Run ${source.id} failed, so it has no results to report.`);
    }
    const parsed = ncaOutput.safeParse(source.output);
    if (!parsed.success) {
      throw new Error(
        `Run ${source.id} was made by nca ${source.tool.version}, whose results this version of pk-harness cannot read; run NCA again and report the new Run.`,
      );
    }
    const nca = parsed.data;
    const { dataset, fingerprint } = await readProjectDataset(project);
    if (fingerprint !== source.datasetFingerprint) {
      throw new Error(
        `The Dataset changed after Run ${source.id} (it was imported again), so the plots would not show the data its results come from. Run NCA again and report the new Run.`,
      );
    }

    const columns = [...PLOT_COLUMNS, ...(dataset.values.BLQ === undefined ? [] : ["BLQ"])];
    const plots = z.object({ individual: z.string(), mean: z.string() }).parse(
      await r.call(
        "concentration_plots",
        {
          records: Object.fromEntries(columns.map((name) => [name, dataset.values[name] ?? []])),
          units: { time: nca.units.tmax, concentration: nca.units.cmax },
        },
        signal === undefined ? {} : { signal },
      ),
    );

    const base = `${PROJECT_LAYOUT.reports}/nca-${source.id}`;
    const figures = { individual: `${base}/individual.svg`, mean: `${base}/mean.svg` };
    const filled = fillReport(ncaReportTemplate(source, nca, figures), [source]);
    const paths = { markdown: `${base}.md`, html: `${base}.html` };
    const svg = new Map([
      [figures.individual, plots.individual],
      [figures.mean, plots.mean],
    ]);
    return {
      output: {
        source: { run: source.id, tool: source.tool.name, toolVersion: source.tool.version },
        files: { ...paths, figures: [figures.individual, figures.mean] },
        values: filled.values.length,
      },
      summary: `NCA report of Run ${source.id}: ${paths.html} and ${paths.markdown}`,
      files: [
        { path: paths.markdown, content: renderMarkdown(filled, { path: paths.markdown }) },
        { path: paths.html, content: renderHtml(filled, { figures: svg }) },
        ...[...svg].map(([path, content]) => ({ path, content })),
      ],
      datasetFingerprint: fingerprint,
    };
  },
  // Where the report is, and which Run it reports: no values (ADR-0002).
  agentView: (result) => result,
});
