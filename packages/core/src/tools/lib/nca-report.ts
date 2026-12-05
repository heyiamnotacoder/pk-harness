import type { RunRecord } from "../../project/index.ts";
import {
  line,
  ref,
  refKey,
  type Block,
  type Inline,
  type PathStep,
  type ReportTemplate,
} from "../../report/index.ts";
import type { NcaOutput } from "./nca.ts";

/** The figures an NCA report shows, by Project-relative path. */
export interface NcaReportFigures {
  readonly individual: string;
  readonly mean: string;
}

type Flag = NcaOutput["subjects"][number]["flags"][number];
type SingleDose = Extract<NcaOutput, { regimen: "single-dose" }>;
type SteadyState = Extract<NcaOutput, { regimen: "steady-state" }>;
type Parameter = keyof SingleDose["units"] | keyof SteadyState["units"];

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
  const r = (...path: PathStep[]) => ref(run.id, ...path);
  const o = (...path: PathStep[]) => r("output", ...path);
  const steady = output.regimen === "steady-state";
  const parameters = steady ? STEADY_STATE : SINGLE_DOSE;
  const units: Readonly<Record<string, string>> = output.units;
  const time = o("units", "tmax");

  /** A parameter's heading, with its unit unless it is dimensionless. */
  const heading = (parameter: Parameter): Inline[] => {
    const name =
      parameter === "cl" || parameter === "vz" ? [o("labels", parameter)] : [NAMES[parameter]];
    return units[parameter] === "1" ? name : line`${name} (${o("units", parameter)})`;
  };
  const subjects = output.subjects.map((subject, index) => ({
    subject,
    s: (...path: PathStep[]) => o("subjects", index, ...path),
  }));
  const criteria = (name: keyof NcaOutput["fitCriteria"]) => o("fitCriteria", name);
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

  const userChosen = subjects.filter(({ subject }) => subject.lambdaZFit.selection === "user");
  const automatic =
    "PKNCA's automatic rule (the best adjusted R² on at least three points after Cmax, preferring more points when nearly equal; from Cmax on after an IV bolus)";
  const options: Inline[][] = [
    steady
      ? line`Regimen: steady state over each subject's last dose, dosing interval τ ${o("tau")} ${time}; times are after the last dose, and steady state is assumed`
      : ["Regimen: single dose; times are after the dose"],
    output.infusionDuration === null
      ? line`Route: ${o("route")}`
      : line`Route: ${o("route")}, each infusion over ${o("infusionDuration")} ${time}`,
    line`AUC method: ${o("aucMethod")} (${AUC_METHODS[output.aucMethod]})`,
    userChosen.length === 0
      ? [`λz: ${automatic} for every subject`]
      : line`λz: on points chosen by the user for subject ${joined(
          userChosen.map(({ s }) => [s("id")]),
          ", ",
        )}; ${automatic} for the others`,
    output.blqRule === null
      ? ["BLQ rule: none needed, as the Dataset has no records below the limit of quantification"]
      : line`BLQ rule: ${o("blqRule", "name")}: ${o("blqRule", "description")}`,
    line`Fit-quality criteria: a subject is flagged when the λz fit's adjusted R² is below ${criteria("minAdjRSquared")}, its span is shorter than ${criteria("minSpanRatio")} half-lives, or more than ${criteria("maxAucPctExtrap")}% of AUCinf is extrapolated`,
  ];

  const flagged = subjects.flatMap(({ subject, s }) =>
    subject.flags.map(
      (flag, index) => line`Subject ${s("id")}: ${s("flags", index)}: ${flagMeaning[flag]}`,
    ),
  );

  const versions = run.versions.r;
  const software: Inline[][] = [
    line`pk-harness ${r("versions", "pkh")}`,
    ...(versions === null
      ? [["R: not used"]]
      : [
          line`R ${r("versions", "r", "version")}`,
          ...Object.keys(versions.packages).map(
            (name) =>
              line`${refKey(run.id, "versions", "r", "packages", name)} ${r("versions", "r", "packages", name)}`,
          ),
        ]),
  ];

  const blocks: Block<Inline>[] = [
    {
      kind: "paragraph",
      content: line`Made from Run ${r("id")}, ${r("tool", "name")} version ${r("tool", "version")}, finished at ${r("finishedAt")}. Dataset fingerprint: ${r("datasetFingerprint")}.`,
    },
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
        ...STATISTICS.map(([statistic]) => [o("summary", parameter, statistic)]),
      ]),
    },
    { kind: "heading", content: ["Results per subject"] },
    {
      kind: "table",
      header: [["ID"], ...parameters.map(heading)],
      rows: subjects.map(({ s }) => [[s("id")], ...parameters.map((parameter) => [s(parameter)])]),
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
      rows: subjects.map(({ subject, s }) => [
        [s("id")],
        [s("lambdaZFit", "selection")],
        [s("lambdaZFit", "points")],
        [s("lambdaZFit", "firstTime")],
        [s("lambdaZFit", "lastTime")],
        [s("lambdaZFit", "adjRSquared")],
        [s("lambdaZFit", "spanRatio")],
        subject.flags.length === 0
          ? ["none"]
          : joined(
              subject.flags.map((_, index) => [s("flags", index)]),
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
        "Each subject's concentrations over time, on linear and logarithmic axes; BLQ records left out.",
      ],
    },
    {
      kind: "figure",
      file: figures.mean,
      caption: [
        "Mean concentration at each sampling time, with bars of one SD; BLQ records left out.",
      ],
    },
    { kind: "heading", content: ["Software"] },
    { kind: "list", items: software },
    {
      kind: "paragraph",
      content: line`Every number in this report is filled in from Run ${r("id")}'s record, not typed by hand. The plots were drawn in R from the Dataset with that fingerprint.`,
    },
  ];

  return {
    title: steady ? ["Steady-state NCA report"] : ["Single-dose NCA report"],
    blocks,
  };
}

/** Inline content joined with a separator. */
function joined(parts: readonly (readonly Inline[])[], separator: string): Inline[] {
  return parts.flatMap((part, index) => (index === 0 ? [...part] : [separator, ...part]));
}
