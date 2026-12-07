/**
 * The Regimen simulation report (M4-2, D21): a simulate-regimen Run's Model
 * and the Run that fitted it, its settings, Regimens and Exposure Targets in
 * words, the probability of target attainment at each MIC, exposure
 * percentiles, and plots of the concentration percentile bands and of PTA
 * against MIC drawn in R, with the Agent's summary and discussion. Every
 * number is a reference into one of the two Runs' records.
 */
import { z } from "zod";
import { parseModelReference } from "../../model/index.ts";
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
import {
  joined,
  narrativeSlot,
  software,
  unreadableRun,
  type ReportBuild,
} from "./report-parts.ts";
import {
  BANDS_FILE,
  simulateRegimenOutput,
  type SimulateRegimenOutput,
} from "./simulate-regimen.ts";

/** The figures a simulation report shows, by Project-relative path; pta is null without MIC targets. */
export interface SimulationReportFigures {
  readonly bands: string;
  readonly pta: string | null;
}

/** What the template shows: the simulation and the Run that fitted its Model. */
export interface SimulationReportData {
  readonly simulation: RunRecord;
  readonly output: SimulateRegimenOutput;
  readonly fit: RunRecord;
  readonly figures: SimulationReportFigures;
  /** The covariates the request stated for every subject, by column; empty unless stated. */
  readonly stated: StatedCovariates;
}

type StatedCovariates = Readonly<Record<string, number | { value: number; unit: string }>>;

/** Covariates stated in the request, as the Run recorded its input. */
const recordedInput = z.object({
  population: z
    .object({
      covariates: z
        .union([
          z.literal("dataset"),
          z.record(
            z.string(),
            z.union([z.number(), z.object({ value: z.number(), unit: z.string() })]),
          ),
        ])
        .optional(),
    })
    .optional(),
});

/** The exposure percentiles, with their column headings. */
const PERCENTILES = [
  ["p5", "Fifth percentile"],
  ["p25", "Twenty-fifth percentile"],
  ["p50", "Median"],
  ["p75", "Seventy-fifth percentile"],
  ["p95", "Ninety-fifth percentile"],
] as const;

/** The targets judged at several MICs, by their index among every Regimen's targets (the same for all). */
function micTargets(output: SimulateRegimenOutput) {
  return (output.regimens[0]?.targets ?? []).flatMap((target, index) =>
    target.attainment.some((attained) => attained.mic !== null) ? [{ target, index }] : [],
  );
}

/** The simulation report's template. Every number is a reference into a Run record. */
export function simulationReportTemplate(data: SimulationReportData): ReportTemplate {
  const { simulation: run, output, fit, figures, stated } = data;
  const fromRun = (...path: PathStep[]) => ref(run.id, ...path);
  const of = (...path: PathStep[]) => fromRun("output", ...path);
  const time = of("units", "time");
  const regimens = output.regimens.map((regimen, index) => ({
    regimen,
    at: (...path: PathStep[]) => of("regimens", index, ...path),
  }));
  // Every Regimen is judged by the same targets, in the same order.
  const withMics = new Set(micTargets(output).map(({ index }) => index));
  const targets = (output.regimens[0]?.targets ?? []).map((target, index) => ({
    target,
    index,
    mic: withMics.has(index),
  }));

  /** A Regimen's PTA for a target (at one of its MICs), with its interval across replicates when there is one. */
  const ptaCell = (regimen: number, target: number, mic: number): Inline[] => {
    const at = (...path: PathStep[]) =>
      of("regimens", regimen, "targets", target, "attainment", mic, ...path);
    const interval = output.regimens[regimen]?.targets[target]?.attainment[mic]?.interval ?? null;
    return interval === null
      ? [at("probability")]
      : line`${at("probability")} (${at("interval", "lower")} to ${at("interval", "upper")})`;
  };

  const settings: Inline[][] = [
    line`Subjects: ${of("settings", "subjects")} simulated subjects${output.settings.replicates === null ? "" : " in each replicate trial"}, the same subjects for every Regimen`,
    output.settings.replicates === null
      ? [
          "Parameter uncertainty: not simulated; the Model's estimates are taken as exact, so only between-subject variability is simulated",
        ]
      : line`Parameter uncertainty: ${of("settings", "replicates")} replicate trials, each with the Model's parameters drawn from its estimates' covariance matrix; a PTA's interval is the fifth to the ninety-fifth percentile of the replicates' PTA`,
    [
      "Residual error: not simulated, so the concentrations are the Model's predictions for each simulated subject",
    ],
    line`Duration: ${of("settings", "duration", "value")} ${of("settings", "duration", "unit")}`,
    covariatesLine(run, output, stated, of),
    line`Random seed: ${of("settings", "seed")}`,
  ];

  const ptaBlocks: TemplateBlock[] = targets.flatMap(({ target, index, mic }) => [
    { kind: "heading", level: 3, content: [of("regimens", 0, "targets", index, "name")] },
    { kind: "paragraph", content: [of("regimens", 0, "targets", index, "description")] },
    mic
      ? {
          kind: "table",
          header: [
            line`MIC (${of("regimens", 0, "targets", index, "attainment", 0, "mic", "unit")})`,
            ...regimens.map(({ at }) => [at("name")]),
          ],
          rows: target.attainment.map((_, m) => [
            [of("regimens", 0, "targets", index, "attainment", m, "mic", "value")],
            ...regimens.map((_, k) => ptaCell(k, index, m)),
          ]),
        }
      : {
          kind: "table",
          header: [["Regimen"], ["PTA"]],
          rows: regimens.map(({ at }, k) => [[at("name")], ptaCell(k, index, 0)]),
        },
  ]);

  const exposureRows = regimens.flatMap(({ regimen, at }) =>
    regimen.targets.flatMap((target, t) =>
      target.exposure === null
        ? []
        : [
            [
              [at("name")],
              [at("targets", t, "name")],
              line`${at("targets", t, "exposure", "metric")} (${at("targets", t, "exposure", "unit")})`,
              ...PERCENTILES.map(([key]) => [at("targets", t, "exposure", key)]),
            ],
          ],
    ),
  );

  const blocks: TemplateBlock[] = [
    {
      kind: "paragraph",
      content: line`Made from Run ${fromRun("id")}, ${fromRun("tool", "name")} version ${fromRun("tool", "version")}, finished at ${fromRun("finishedAt")}. Dataset fingerprint: ${fromRun("datasetFingerprint")}.`,
    },
    {
      kind: "paragraph",
      content: [
        "Not for clinical use. These are simulations from a population model, for research and for planning studies; they are not dosing advice for any patient.",
      ],
    },
    narrativeSlot("summary"),
    { kind: "heading", content: ["The Model"] },
    {
      kind: "paragraph",
      content: line`Model ${of("model", "reference")}${output.model.label === null ? "" : line`, ${of("model", "label")}`}: ${of("model", "description")}.`,
    },
    {
      kind: "list",
      items: [
        line`Fitted by ${ref(fit.id, "tool", "name")} version ${ref(fit.id, "tool", "version")} in Run ${ref(fit.id, "id")}, finished at ${ref(fit.id, "finishedAt")}`,
        ...(output.model.custom
          ? [
              [
                "A Custom Model: its code was checked again by pk-harness before it was simulated, and nothing in it was run as R code",
              ],
            ]
          : []),
        line`Units: time in ${time}, concentrations in ${of("units", "concentration")}`,
      ],
    },
    { kind: "heading", content: ["Simulation settings"] },
    { kind: "list", items: settings },
    { kind: "heading", content: ["Regimens"] },
    {
      kind: "table",
      header: [["Regimen"], ["Doses simulated"], ["Description"]],
      rows: regimens.map(({ at }) => [[at("name")], [at("doses")], [at("description")]]),
    },
    { kind: "heading", content: ["Probability of target attainment"] },
    {
      kind: "paragraph",
      content: [
        "The probability of target attainment (PTA) is the share of simulated subjects whose exposure met the target, between zero and one",
        output.settings.replicates === null
          ? "."
          : ", pooled over the replicate trials; in brackets, the fifth to the ninety-fifth percentile of the replicates' PTA.",
      ],
    },
    ...ptaBlocks,
    ...(figures.pta === null
      ? []
      : [
          {
            kind: "figure" as const,
            file: figures.pta,
            caption: [
              "Each Regimen's PTA against the MIC, on a logarithmic MIC axis, for each target judged at several MICs.",
            ],
          },
        ]),
    { kind: "heading", content: ["Exposure"] },
    exposureRows.length === 0
      ? {
          kind: "paragraph",
          content: [
            "No target has an exposure metric to summarise: each is a time above a concentration.",
          ],
        }
      : {
          kind: "table",
          header: [
            ["Regimen"],
            ["Target"],
            ["Metric"],
            ...PERCENTILES.map(([, heading]) => [heading]),
          ],
          rows: exposureRows,
        },
    { kind: "heading", content: ["Concentrations over time"] },
    {
      kind: "figure",
      file: figures.bands,
      caption: line`Each Regimen's simulated concentrations against time (${time}): the median, the middle half of subjects and the middle nine in ten.`,
    },
    { kind: "heading", content: ["Warnings"] },
    output.warnings.length === 0
      ? { kind: "paragraph", content: ["The simulation raised no warning."] }
      : { kind: "list", items: output.warnings.map((_, w) => [of("warnings", w)]) },
    narrativeSlot("discussion"),
    { kind: "heading", content: ["Software"] },
    { kind: "list", items: software(run) },
    {
      kind: "paragraph",
      content: line`Every number in this report is filled in from the records of Runs ${fromRun("id")} and ${ref(fit.id, "id")}, not typed by hand. The plots were drawn in R from Run ${fromRun("id")}'s results and concentration bands.`,
    },
  ];

  return {
    title: [
      "Regimen simulation report",
      ...(output.model.label === null ? [] : line`: ${of("model", "label")}`),
    ],
    blocks,
  };
}

/** How the simulated subjects got their covariates. */
function covariatesLine(
  run: RunRecord,
  output: SimulateRegimenOutput,
  stated: StatedCovariates,
  of: (...path: PathStep[]) => Inline,
): Inline[] {
  switch (output.settings.covariates) {
    case "none":
      return ["Covariates: none, as the Model uses none"];
    case "dataset":
      return output.settings.excludedSubjects === 0
        ? ["Covariates: each simulated subject has those of a Dataset subject drawn at random"]
        : line`Covariates: each simulated subject has those of a Dataset subject drawn at random, leaving out ${of("settings", "excludedSubjects")} Dataset subjects with a missing covariate`;
    case "stated": {
      const at = (name: string, ...path: PathStep[]) =>
        ref(run.id, "input", "population", "covariates", name, ...path);
      return line`Covariates: stated, the same for every simulated subject: ${joined(
        Object.entries(stated).map(([name, value]) =>
          typeof value === "number"
            ? line`${name} ${at(name)}`
            : line`${name} ${at(name, "value")} ${at(name, "unit")}`,
        ),
        ", ",
      )}`;
    }
  }
}

/**
 * What the report of a succeeded simulate-regimen Run is built from. Refuses
 * one whose record this version cannot read, and one whose bands file is
 * gone.
 */
export async function simulationReport(
  source: RunRecord,
  { project, r, signal }: ToolContext,
): Promise<ReportBuild> {
  const parsed = simulateRegimenOutput.safeParse(source.output);
  const input = recordedInput.safeParse(source.input);
  if (!parsed.success || !input.success || source.datasetFingerprint === null) {
    throw unreadableRun(source, "simulate again");
  }
  const output = parsed.data;
  const covariates = input.data.population?.covariates;
  const stated = typeof covariates === "object" ? covariates : {};
  const datasetFingerprint = source.datasetFingerprint;
  const bandsPath = source.runFiles.find((path) => path.endsWith(`/${BANDS_FILE}`));
  if (bandsPath === undefined) {
    throw new Error(`Run ${source.id} did not keep its concentration bands file.`);
  }
  const fit = await project.readRun(parseModelReference(output.model.reference).run);
  const base = `${PROJECT_LAYOUT.reports}/simulation-${source.id}`;
  const judgedAtMics = micTargets(output);
  const figures: SimulationReportFigures = {
    bands: `${base}/concentrations.svg`,
    pta: judgedAtMics.length === 0 ? null : `${base}/pta.svg`,
  };
  return {
    source,
    template: simulationReportTemplate({ simulation: source, output, fit, figures, stated }),
    runs: [source, fit],
    base,
    name: `Simulation report of Run ${source.id}`,
    datasetFingerprint,
    async figures() {
      const plots = z.object({ bands: z.string(), pta: z.string().nullable() }).parse(
        await r.call(
          "simulation_plots",
          {
            bands: await project.readText(bandsPath),
            regimens: output.regimens.map((regimen) => regimen.name),
            targets: judgedAtMics.map(({ target, index }) => ({
              name: target.name,
              mic_unit: target.attainment[0]?.mic?.unit ?? "",
              regimens: output.regimens.map((regimen) => {
                const attainment = regimen.targets[index]?.attainment ?? [];
                return {
                  mic: attainment.map((attained) => attained.mic?.value ?? null),
                  probability: attainment.map((attained) => attained.probability),
                };
              }),
            })),
            units: output.units,
          },
          signal === undefined ? {} : { signal },
        ),
      );
      const svg = new Map([[figures.bands, plots.bands]]);
      if (figures.pta !== null && plots.pta !== null) svg.set(figures.pta, plots.pta);
      return { svg, files: [...svg].map(([path, content]) => ({ path, content })) };
    },
  };
}
