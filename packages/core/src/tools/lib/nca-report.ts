/**
 * The NCA report (M1-9): an nca Run's options, summary statistics,
 * per-subject results, λz fits and flags, concentration–time plots drawn in
 * R, software and Dataset fingerprint, with the Agent's summary and
 * discussion (D21).
 */
import { z } from "zod";
import { PROJECT_LAYOUT, type RunRecord } from "../../project/index.ts";
import {
  line,
  ref,
  type Inline,
  type PathStep,
  type ReportTemplate,
  type TemplateBlock,
} from "../../report/index.ts";
import type { ToolContext } from "../../tool/index.ts";
import { fittedModelsIn, formatModelReference } from "../../model/index.ts";
import { FITTING_TOOLS } from "./models.ts";
import { ncaOutput, ncaRecords, type NcaOutput } from "./nca.ts";
import { readProjectDataset } from "./project-dataset.ts";
import { article, joined, narrativeSlot, software, type ReportBuild } from "./report-parts.ts";

/** The figures an NCA report shows, by Project-relative path. */
export interface NcaReportFigures {
  readonly individual: string;
  readonly mean: string;
}

type Flag = NcaOutput["subjects"][number]["flags"][number];
type SingleDose = Extract<NcaOutput, { regimen: "single-dose" }>;
type SteadyState = Extract<NcaOutput, { regimen: "steady-state" }>;
type Parameter = keyof SingleDose["units"] | keyof SteadyState["units"];

/** What an nca Run's recorded input says of λz points the user chose. */
const recordedInput = z.object({
  lambdaZPoints: z.array(z.object({ id: z.number(), times: z.array(z.number()) })),
});

/** Parameter headings; clearance and volume take the Run's own labels (such as CL/F). */
const NAMES: Record<Exclude<Parameter, "cl" | "vz">, string> = {
  cmax: "Cmax",
  tmax: "Tmax",
  auclast: "AUClast",
  aucinf: "AUCinf",
  aucPctExtrap: "AUC%extrap",
  cmin: "Cmin",
  ctau: "Cτ",
  auctau: "AUCτ",
  cavg: "Cavg",
  fluctuation: "Fluctuation",
  swing: "Swing",
  halfLife: "t½",
  lambdaZ: "λz",
  accumulationIndex: "Accumulation index",
};

const SINGLE_DOSE: readonly Parameter[] = [
  "cmax",
  "tmax",
  "auclast",
  "aucinf",
  "aucPctExtrap",
  "halfLife",
  "lambdaZ",
  "cl",
  "vz",
];
const STEADY_STATE: readonly Parameter[] = [
  "cmax",
  "tmax",
  "cmin",
  "ctau",
  "auctau",
  "cavg",
  "fluctuation",
  "swing",
  "halfLife",
  "lambdaZ",
  "accumulationIndex",
  "cl",
  "vz",
];

const STATISTICS = [
  ["n", "n"],
  ["mean", "Mean"],
  ["sd", "SD"],
  ["cv", "CV%"],
  ["geometricMean", "Geometric mean"],
  ["geometricCv", "Geometric CV%"],
  ["median", "Median"],
  ["min", "Min"],
  ["max", "Max"],
] as const;

const AUC_METHODS: Record<NcaOutput["aucMethod"], string> = {
  "linear-up-log-down":
    "the linear trapezoidal rule while concentrations rise or stay level, the logarithmic rule while they fall",
  linear: "the linear trapezoidal rule throughout",
};

/**
 * An NCA Run's report: its options, summary statistics, per-subject results,
 * λz fits and flags, plots, software and Dataset fingerprint. Every number is
 * a reference into the Run's record.
 */
export function ncaReportTemplate(
  run: RunRecord,
  output: NcaOutput,
  figures: NcaReportFigures,
): ReportTemplate {
  const fromRun = (...path: PathStep[]) => ref(run.id, ...path);
  const fromOutput = (...path: PathStep[]) => fromRun("output", ...path);
  const steady = output.regimen === "steady-state";
  const parameters = steady ? STEADY_STATE : SINGLE_DOSE;
  const units: Readonly<Record<string, string>> = output.units;
  const time = fromOutput("units", "tmax");

  /** A parameter's heading, with its unit unless it is dimensionless. */
  const heading = (parameter: Parameter): Inline[] => {
    const name =
      parameter === "cl" || parameter === "vz"
        ? [fromOutput("labels", parameter)]
        : [NAMES[parameter]];
    return units[parameter] === "1" ? name : line`${name} (${fromOutput("units", parameter)})`;
  };
  const subjects = output.subjects.map((subject, index) => ({
    subject,
    of: (...path: PathStep[]) => fromOutput("subjects", index, ...path),
  }));
  const criteria = (name: keyof NcaOutput["fitCriteria"]) => fromOutput("fitCriteria", name);
  const flagMeaning: Record<Flag, Inline[]> = {
    "lambda-z-not-estimated": [
      "no terminal phase could be fitted, so λz, t½ and the parameters that depend on them are not calculated",
    ],
    "adj-r-squared-low": line`the λz fit's adjusted R² is below ${criteria("minAdjRSquared")}`,
    "span-ratio-short": line`the λz fit spans fewer than ${criteria("minSpanRatio")} half-lives`,
    "auc-extrapolation-high": line`more than ${criteria("maxAucPctExtrap")}% of AUCinf is extrapolated`,
    "auctau-extrapolated": [
      "the last measurable concentration came before the end of the interval, so Cτ and the end of AUCτ were extrapolated with λz",
    ],
  };

  /** The route, with how long the infusions ran: one duration for all, or each subject's own. */
  const routeLine = (): Inline[] => {
    if (output.infusionDuration !== null) {
      return line`Route: ${fromOutput("route")}, each infusion over ${fromOutput("infusionDuration")} ${time}`;
    }
    const infused = subjects.filter(({ subject }) => subject.infusionDuration !== null);
    if (infused.length === 0) return line`Route: ${fromOutput("route")}`;
    return line`Route: ${fromOutput("route")}, each subject's infusion over its own duration: ${joined(
      infused.map(({ of }) => line`subject ${of("id")} ${of("infusionDuration")} ${time}`),
      "; ",
    )}`;
  };

  const chosen = recordedInput.parse(run.input).lambdaZPoints;
  const automatic =
    "PKNCA's automatic rule (the best adjusted R² on at least three points after Cmax, preferring more points when nearly equal; from Cmax on after an IV bolus)";
  const options: Inline[][] = [
    steady
      ? line`Regimen: steady state over each subject's last dose, dosing interval τ ${fromOutput("tau")} ${time}; times are after the last dose, and steady state is assumed`
      : ["Regimen: single dose; times are after the dose"],
    routeLine(),
    line`AUC method: ${fromOutput("aucMethod")} (${AUC_METHODS[output.aucMethod]})`,
    chosen.length === 0
      ? [`λz: ${automatic} for every subject`]
      : line`λz: ${automatic}, except on the points the user chose (times after the ${steady ? "last dose" : "dose"}): ${joined(
          chosen.map(({ times }, index) => {
            const point = (...path: PathStep[]) =>
              fromRun("input", "lambdaZPoints", index, ...path);
            return line`subject ${point("id")} at ${joined(
              times.map((_, t) => [point("times", t)]),
              ", ",
            )} ${time}`;
          }),
          "; ",
        )}`,
    output.blqRule === null
      ? ["BLQ rule: none needed, as the Dataset has no records below the limit of quantification"]
      : line`BLQ rule: ${fromOutput("blqRule", "name")}: ${fromOutput("blqRule", "description")}`,
    steady
      ? line`Fit-quality criteria: a subject is flagged when the λz fit's adjusted R² is below ${criteria("minAdjRSquared")} or its span is shorter than ${criteria("minSpanRatio")} half-lives, and when Cτ and the end of AUCτ had to be extrapolated with λz`
      : line`Fit-quality criteria: a subject is flagged when the λz fit's adjusted R² is below ${criteria("minAdjRSquared")}, its span is shorter than ${criteria("minSpanRatio")} half-lives, or more than ${criteria("maxAucPctExtrap")}% of AUCinf is extrapolated`,
  ];

  const flagged = subjects.flatMap(({ subject, of }) =>
    subject.flags.map(
      (flag, index) => line`Subject ${of("id")}: ${of("flags", index)}: ${flagMeaning[flag]}`,
    ),
  );

  const blocks: TemplateBlock[] = [
    {
      kind: "paragraph",
      content: line`Made from Run ${fromRun("id")}, ${fromRun("tool", "name")} version ${fromRun("tool", "version")}, finished at ${fromRun("finishedAt")}. Dataset fingerprint: ${fromRun("datasetFingerprint")}.`,
    },
    narrativeSlot("summary"),
    { kind: "heading", content: ["Analysis options"] },
    { kind: "list", items: options },
    { kind: "heading", content: ["Summary statistics"] },
    {
      kind: "paragraph",
      content: [
        "Across the subjects with a value, flagged subjects included. CV% is the arithmetic coefficient of variation; NC means not calculated.",
      ],
    },
    {
      kind: "table",
      header: [["Parameter"], ...STATISTICS.map(([, name]) => [name])],
      rows: parameters.map((parameter) => [
        heading(parameter),
        ...STATISTICS.map(([statistic]) => [fromOutput("summary", parameter, statistic)]),
      ]),
    },
    { kind: "heading", content: ["Results per subject"] },
    {
      kind: "table",
      header: [["ID"], ...parameters.map(heading)],
      rows: subjects.map(({ of }) => [
        [of("id")],
        ...parameters.map((parameter) => [of(parameter)]),
      ]),
    },
    { kind: "heading", content: ["Terminal phase (λz) fits"] },
    {
      kind: "table",
      header: [
        ["ID"],
        ["Selection"],
        ["Points"],
        line`From (${time})`,
        line`To (${time})`,
        ["Adjusted R²"],
        ["Span ratio"],
        ["Flags"],
      ],
      rows: subjects.map(({ subject, of }) => [
        [of("id")],
        [of("lambdaZFit", "selection")],
        [of("lambdaZFit", "points")],
        [of("lambdaZFit", "firstTime")],
        [of("lambdaZFit", "lastTime")],
        [of("lambdaZFit", "adjRSquared")],
        [of("lambdaZFit", "spanRatio")],
        subject.flags.length === 0
          ? ["none"]
          : joined(
              subject.flags.map((_, index) => [of("flags", index)]),
              ", ",
            ),
      ]),
    },
    { kind: "heading", content: ["Fit-quality flags"] },
    flagged.length === 0
      ? { kind: "paragraph", content: ["No subject was flagged."] }
      : { kind: "list", items: flagged },
    { kind: "heading", content: ["Concentration–time plots"] },
    {
      kind: "figure",
      file: figures.individual,
      caption: [
        "Each subject's concentrations against the Dataset's time, over every dose, on linear and logarithmic axes; BLQ records left out.",
      ],
    },
    {
      kind: "figure",
      file: figures.mean,
      caption: [
        "Mean concentration at each of the Dataset's sampling times, over every dose, with bars of one SD; BLQ records left out.",
      ],
    },
    narrativeSlot("discussion"),
    { kind: "heading", content: ["Software"] },
    { kind: "list", items: software(run) },
    {
      kind: "paragraph",
      content: line`Every number in this report is filled in from Run ${fromRun("id")}'s record, not typed by hand. The plots were drawn in R from the Dataset with that fingerprint.`,
    },
  ];

  return {
    title: steady ? ["Steady-state NCA report"] : ["Single-dose NCA report"],
    blocks,
  };
}

/**
 * What the NCA report of an nca Run is built from. Refuses another Tool's
 * Run, a failed one, one whose output this version cannot read, and one whose
 * Dataset has since been replaced, since its plots are drawn from the Dataset.
 */
export async function ncaReport(
  runId: string,
  { project, r, signal }: ToolContext,
): Promise<ReportBuild> {
  const source = await project.readRun(runId);
  const tool = source.tool.name;
  if (tool !== "nca") {
    // A fitted Model is reported by its reference: a fit's Run id, or one of its Candidate Models.
    const example = FITTING_TOOLS.includes(tool)
      ? (fittedModelsIn(source).map((model) => formatModelReference(model.reference))[0] ??
        source.id)
      : null;
    throw new Error(
      `Run ${source.id} is ${article(tool)} ${tool} Run, not an nca Run${example === null ? "." : `: report a fitted Model with model, such as ${example}.`}`,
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
  const base = `${PROJECT_LAYOUT.reports}/nca-${source.id}`;
  const figures = { individual: `${base}/individual.svg`, mean: `${base}/mean.svg` };
  return {
    source,
    template: ncaReportTemplate(source, nca, figures),
    runs: [source],
    base,
    name: `NCA report of Run ${source.id}`,
    datasetFingerprint: fingerprint,
    async figures() {
      const plots = z.object({ individual: z.string(), mean: z.string() }).parse(
        await r.call(
          "concentration_plots",
          {
            data: ncaRecords(dataset),
            units: { time: nca.units.tmax, concentration: nca.units.cmax },
          },
          signal === undefined ? {} : { signal },
        ),
      );
      const svg = new Map([
        [figures.individual, plots.individual],
        [figures.mean, plots.mean],
      ]);
      return { svg, files: [...svg].map(([path, content]) => ({ path, content })) };
    },
  };
}
