import { resolveInRun } from "@pkh/core";
import type {
  CompareModelsOutput,
  CovariateSearchOutput,
  CovariateSearchPreview,
  DatasetProfile,
  DiagnoseModelOutput,
  FileProfile,
  FitModelOutput,
  ImportDatasetOutput,
  ImportDatasetPreview,
  NcaOutput,
  IndividualizeDoseOutput,
  PublishedModelsOutput,
  ReportOutput,
  RunRecord,
  SelectModelOutput,
  SimulateRegimenOutput,
} from "@pkh/core";

const display = new Intl.NumberFormat("en", { maximumSignificantDigits: 5, useGrouping: false });

/** Show a value to people: at most 5 significant digits. The Run keeps full precision. */
export function show(value: number | null): string {
  return value === null ? "–" : display.format(value);
}

export function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = header.map((cell, column) =>
    Math.max(cell.length, ...rows.map((row) => (row[column] ?? "").length)),
  );
  const line = (cells: readonly string[]) =>
    cells
      .map((cell, column) => cell.padEnd(widths[column] ?? 0))
      .join("  ")
      .trimEnd();
  return [line(header), ...rows.map(line)].join("\n");
}

function describeColumns(
  columns: readonly { readonly name: string; readonly unit: string | null }[],
): string {
  return columns.map((c) => (c.unit === null ? c.name : `${c.name} (${c.unit})`)).join(", ");
}

export function indent(text: string): string {
  return text
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
}

/** The de-identification preview of `pkh import`, shown before anything is written. */
export function formatImportPreview(preview: ImportDatasetPreview): string {
  const parts = ["De-identification preview (nothing has been written yet):"];
  if (preview.changes.length > 0) {
    parts.push(
      indent(
        table(
          ["Column", "Action", "Detail"],
          preview.changes.map((c) => [c.column, c.action, c.detail]),
        ),
      ),
    );
  }
  if (preview.suspected.length > 0) {
    parts.push(
      "",
      "Columns that look like Identifiers (decide with --drop COLUMN or --keep COLUMN):",
      indent(
        table(
          ["Column", "Why"],
          preview.suspected.map((s) => [s.column, s.reason]),
        ),
      ),
    );
  }
  if (preview.problems.length > 0) {
    parts.push("", "Problems to fix first:", ...preview.problems.map((p) => `  ${p}`));
  }
  if (preview.dataset !== null) {
    const { subjects, doses, observations, blq, columns } = preview.dataset;
    const belowLloq = blq > 0 ? ` (${String(blq)} below the LLOQ)` : "";
    parts.push(
      "",
      `Dataset to write: ${String(subjects)} subjects, ${String(doses)} doses, ${String(observations)} observations${belowLloq}.`,
      `Columns: ${describeColumns(columns)}`,
    );
  }
  return `${parts.join("\n")}\n`;
}

function formatImport(output: ImportDatasetOutput): string {
  return `Columns: ${describeColumns(output.columns)}\nOriginal file fingerprint: ${output.sourceFingerprint}\n`;
}

type NcaSubject = NcaOutput["subjects"][number];
type Statistics = NcaOutput["summary"]["cmax"];

function formatFlags(subject: NcaSubject, criteria: NcaOutput["fitCriteria"]): string {
  const text: Record<NcaSubject["flags"][number], string> = {
    "lambda-z-not-estimated": "λz not estimated",
    "adj-r-squared-low": `adj. R² < ${show(criteria.minAdjRSquared)}`,
    "span-ratio-short": `span ratio < ${show(criteria.minSpanRatio)}`,
    "auc-extrapolation-high": `AUC%extrap > ${show(criteria.maxAucPctExtrap)}%`,
    "auctau-extrapolated": "AUCτ extrapolated past the last sample",
  };
  return subject.flags.map((flag) => text[flag]).join("; ");
}

/** One reported parameter: its heading, and its value per subject and across subjects. */
interface NcaColumn {
  readonly heading: string;
  readonly values: readonly (number | null)[];
  readonly statistics: Statistics;
}

/** The columns of either regimen's results, in the order given. */
function columnsOf<K extends string>(
  parameters: readonly (readonly [K, string])[],
  output: {
    readonly units: Readonly<Record<K, string>>;
    readonly subjects: readonly Readonly<Record<K, number | null>>[];
    readonly summary: Readonly<Record<K, Statistics>>;
  },
): NcaColumn[] {
  return parameters.map(([parameter, name]) => {
    const unit = output.units[parameter];
    return {
      // Dimensionless ratios ("1") are shown without a unit.
      heading: unit === "1" ? name : `${name} (${unit})`,
      values: output.subjects.map((s) => s[parameter]),
      statistics: output.summary[parameter],
    };
  });
}

function ncaColumns(output: NcaOutput): NcaColumn[] {
  const { labels } = output;
  if (output.regimen === "single-dose") {
    return columnsOf(
      [
        ["cmax", "Cmax"],
        ["tmax", "Tmax"],
        ["auclast", "AUClast"],
        ["aucinf", "AUCinf"],
        ["aucPctExtrap", "AUC%extrap"],
        ["halfLife", "t½"],
        ["lambdaZ", "λz"],
        ["cl", labels.cl],
        ["vz", labels.vz],
      ],
      output,
    );
  }
  return columnsOf(
    [
      ["cmax", "Cmax"],
      ["tmax", "Tmax"],
      ["cmin", "Cmin"],
      ["ctau", "Cτ"],
      ["auctau", "AUCτ"],
      ["cavg", "Cavg"],
      ["fluctuation", "Fluctuation"],
      ["swing", "Swing"],
      ["halfLife", "t½"],
      ["lambdaZ", "λz"],
      ["accumulationIndex", "Accumulation index"],
      ["cl", labels.cl],
      ["vz", labels.vz],
    ],
    output,
  );
}

function formatNca(output: NcaOutput): string {
  const columns = ncaColumns(output);
  const results = table(
    ["ID", ...columns.map((column) => column.heading)],
    output.subjects.map((s, row) => [
      String(s.id),
      ...columns.map((column) => show(column.values[row] ?? null)),
    ]),
  );
  const fits = table(
    ["ID", "λz points", `Fit from–to (${output.units.tmax})`, "Adj. R²", "Span ratio", "Flags"],
    output.subjects.map((s) => {
      const fit = s.lambdaZFit;
      return [
        String(s.id),
        `${fit.points === null ? "–" : String(fit.points)}${fit.selection === "user" ? " (user)" : ""}`,
        fit.firstTime === null ? "–" : `${show(fit.firstTime)}–${show(fit.lastTime)}`,
        show(fit.adjRSquared),
        show(fit.spanRatio),
        formatFlags(s, output.fitCriteria),
      ];
    }),
  );
  const summary = table(
    ["Parameter", "n", "Mean", "SD", "Geo. mean", "CV%", "Geo. CV%", "Median", "Min", "Max"],
    columns.map(({ heading, statistics: stats }) => [
      heading,
      String(stats.n),
      ...[
        stats.mean,
        stats.sd,
        stats.geometricMean,
        stats.cv,
        stats.geometricCv,
        stats.median,
        stats.min,
        stats.max,
      ].map(show),
    ]),
  );
  const method = output.aucMethod === "linear" ? "linear trapezoidal" : "linear-up/log-down";
  const time = output.units.tmax;
  const route =
    output.infusionDuration !== null
      ? `${output.route} over ${show(output.infusionDuration)} ${time}`
      : output.subjects.some((s) => s.infusionDuration !== null)
        ? `${output.route}, each subject's infusion over ${output.subjects
            .flatMap((s) =>
              s.infusionDuration === null
                ? []
                : [`${show(s.infusionDuration)} ${time} (subject ${String(s.id)})`],
            )
            .join(", ")}`
        : output.route;
  const blq =
    output.blqRule === null
      ? ""
      : ` BLQ rule: ${output.blqRule.name} (${output.blqRule.description}).`;
  const context =
    output.regimen === "steady-state"
      ? `Steady state over the last dose, tau ${show(output.tau)} ${time}. Route: ${route}. AUC method: ${method}.${blq} Times are after the last dose.`
      : `Route: ${route}. AUC method: ${method}.${blq} Times are after the dose.`;
  return (
    [
      context,
      results,
      `Terminal phase (λz) fits:\n${fits}`,
      `Summary across subjects:\n${summary}`,
    ].join("\n\n") + "\n"
  );
}

type ProfileColumn = DatasetProfile["columns"][number];

const BASIS_LABELS: Record<ProfileColumn["basis"], string> = {
  records: "all records",
  "observation-records": "observation records",
  "dose-records": "dose records",
  "blq-records": "BLQ records",
  subjects: "subjects",
};

/** "3" when every subject has the same count, else "2–4". */
function perSubject(range: { readonly min: number; readonly max: number }): string {
  return range.min === range.max ? String(range.min) : `${String(range.min)}–${String(range.max)}`;
}

function showRange(range: { readonly min: number | null; readonly max: number | null }): string {
  return range.min === null ? "–" : `${show(range.min)}–${show(range.max)}`;
}

function formatProfile(profile: DatasetProfile): string {
  const times = profile.samplingTimes;
  const overview = [
    `Origin: ${profile.origin}. Route: ${profile.route ?? "not recorded"}.`,
    `Records: ${String(profile.records)}. Subjects: ${String(profile.subjects)}. Doses: ${String(profile.doses)} (${perSubject(profile.perSubject.doses)} per subject).`,
    `Observations: ${String(profile.observations)} (${perSubject(profile.perSubject.observations)} per subject), ${String(profile.blq)} below the LLOQ.`,
    `Sampling times: ${showRange(times.time)} ${times.unit}; after the latest dose: ${showRange(times.timeAfterDose)} ${times.unit}.`,
  ].join("\n");
  const columns = table(
    [
      "Column",
      "Unit",
      "Described over",
      "Missing",
      "n",
      "Mean",
      "SD",
      "CV%",
      "Median",
      "Min",
      "Max",
      "Note",
    ],
    profile.columns.map((c) => {
      const stats = c.statistics;
      return [
        c.name,
        c.unit ?? "–",
        BASIS_LABELS[c.basis],
        `${String(c.missing)} of ${String(c.total)}`,
        ...(stats === null
          ? ["", "", "", "", "", "", ""]
          : [
              String(stats.n),
              ...[stats.mean, stats.sd, stats.cv, stats.median, stats.min, stats.max].map(show),
            ]),
        c.timeVarying === true ? "changes within subjects" : "",
      ];
    }),
  );
  const notes =
    "DV statistics leave out BLQ records. A covariate is described by each subject's first value.";
  return `${[overview, columns, notes, `Plots: ${profile.plots.mean}, ${profile.plots.individual}`].join("\n\n")}\n`;
}

/** The pre-import Profile of an original file: never a value of a column that may hold Identifiers. */
function formatFileProfile(profile: FileProfile): string {
  const columns = table(
    ["Column", "Kind", "Unit", "Missing", "BLQ", "n", "Mean", "SD", "Median", "Min", "Max", "Note"],
    profile.columns.map((c) => {
      const stats = c.statistics;
      return [
        c.name,
        c.kind,
        c.unit ?? "–",
        String(c.missing),
        String(c.blq),
        ...(stats === null
          ? ["", "", "", "", "", ""]
          : [
              String(stats.n),
              ...[stats.mean, stats.sd, stats.median, stats.min, stats.max].map(show),
            ]),
        c.identifier === null ? "" : `Identifier: ${c.identifier}`,
      ];
    }),
  );
  const suggested = profile.suggestions
    .map((s) => `${s.standard}=${s.column}${s.unit === null ? "" : ` in ${s.unit}`}`)
    .join(", ");
  const parts = [
    `Rows: ${String(profile.rows)}. Nothing has been imported.`,
    columns,
    "Columns that may hold Identifiers show no statistics. BLQ counts markers such as BLQ or <0.5.",
  ];
  if (suggested !== "") parts.push(`Suggested mapping: ${suggested}`);
  return `${parts.join("\n\n")}\n`;
}

/** A share as a percentage. */
function share(value: number | null): string {
  return value === null ? "–" : `${show(100 * value)}%`;
}

/** A p-value: at most 2 significant digits, and "< 0.0001" below that. */
function pValue(value: number | null): string {
  if (value === null) return "–";
  return value < 1e-4 ? "< 0.0001" : value.toPrecision(2);
}

function formatDiagnosis(runId: string, output: DiagnoseModelOutput): string {
  const { summary, units } = output;
  const lines = [`Model ${output.model}: ${output.description}`, ""];
  const { residuals, npde, vpc } = summary;
  lines.push(
    `Observations: ${String(summary.counts.observations)} from ${String(summary.counts.subjects)} subjects` +
      (summary.counts.censored > 0
        ? `; ${String(summary.counts.censored)} censored records, left out of residuals and NPDE and kept at the LLOQ in the VPC`
        : ""),
  );
  if (residuals !== null) {
    lines.push(
      `CWRES: mean ${show(residuals.mean)}, SD ${show(residuals.sd)}, ${share(residuals.beyond2)} beyond ±2`,
      `  trend against time: slope ${show(residuals.time.slope)} per ${units.time} (p ${pValue(residuals.time.slopePValue)}), across bins p ${pValue(residuals.time.binsPValue)}`,
      `  trend against PRED: slope ${show(residuals.prediction.slope)} per ${units.concentration} (p ${pValue(residuals.prediction.slopePValue)}), across bins p ${pValue(residuals.prediction.binsPValue)}`,
    );
  }
  if (npde !== null) {
    lines.push(
      `NPDE: mean ${show(npde.mean)} (p ${pValue(npde.meanPValue)}), variance ${show(npde.variance)} (p ${pValue(npde.variancePValue)}), normality p ${pValue(npde.normalityPValue)}, global p ${pValue(npde.globalPValue)}`,
    );
  }
  const shrinkage = summary.shrinkage.eta.map(
    (eta) => `η ${eta.parameter} ${show(eta.shrinkage)}%`,
  );
  lines.push(`Shrinkage: ${[...shrinkage, `ε ${show(summary.shrinkage.epsilon)}%`].join(", ")}`);
  const error = (kind: "population" | "individual") => {
    const found = summary.predictionError[kind];
    return found === null ? "–" : `bias ${show(found.bias)}%, precision ${show(found.precision)}%`;
  };
  lines.push(`Prediction error: PRED ${error("population")}; IPRED ${error("individual")}`, "");
  lines.push(
    `VPC (${String(vpc.simulations)} simulations, seed ${String(vpc.seed)}): ${share(vpc.outside)} of observations outside the ${String(vpc.predictionInterval)}% prediction interval`,
    table(
      [
        `Time (${units.time})`,
        "Observations",
        "Outside",
        "5th",
        "50th",
        "95th",
        ...(vpc.censoredAtLloq ? ["<LLOQ observed", "<LLOQ simulated"] : []),
      ],
      vpc.bins.map((bin) => [
        `${show(bin.lower)}–${show(bin.upper)}`,
        String(bin.observations),
        share(bin.outside),
        ...bin.percentiles.map((p) => (p.withinConfidenceInterval ? "within" : "OUTSIDE")),
        ...(bin.belowLloq === null
          ? []
          : [share(bin.belowLloq.observed), share(bin.belowLloq.simulated)]),
      ]),
    ),
    `5th/50th/95th: whether the observed percentile lies within its simulated ${String(vpc.confidenceInterval)}% confidence interval.`,
    "",
    `Plots in runs/${runId}/: ${output.plots.map((plot) => plot.svg).join(", ")}`,
    "",
  );
  return lines.join("\n");
}

/** An estimate's RSE% and 95% CI cells, or "fixed" for one that was not estimated. */
function precision(e: {
  fixed: boolean;
  rse: number | null;
  ciLower: number | null;
  ciUpper: number | null;
}): [string, string] {
  return [
    e.fixed ? "fixed" : show(e.rse),
    e.ciLower === null ? "–" : `${show(e.ciLower)}–${show(e.ciUpper)}`,
  ];
}

function formatFit(output: FitModelOutput, runFiles: readonly string[]): string {
  const parameters = table(
    ["Parameter", "Estimate", "Unit", "RSE%", "95% CI", "CV%", "Shrinkage%"],
    output.parameters.map((p) => [
      p.name,
      show(p.estimate),
      p.unit,
      ...precision(p),
      show(p.variability?.cv ?? null),
      show(p.variability?.shrinkage ?? null),
    ]),
  );
  const effects =
    output.covariateEffects.length === 0
      ? []
      : [
          table(
            ["Covariate effect", "Form", "Estimate", "RSE%", "95% CI"],
            output.covariateEffects.map((e) => [
              `${e.column}${e.level === null ? "" : ` = ${show(e.level)}`} on ${e.parameter}`,
              e.form,
              show(e.estimate),
              ...precision(e),
            ]),
          ),
        ];
  const { additive, proportional } = output.residualError;
  const residual = [
    ...(additive === undefined ? [] : [`additive ${show(additive.estimate)} ${additive.unit}`]),
    ...(proportional === undefined ? [] : [`proportional ${show(proportional.estimate)}`]),
  ].join(", ");
  const model = output.fittedModel;
  const { convergence } = output;
  const covariance =
    convergence.covarianceStep === "succeeded"
      ? `covariance step succeeded (condition number ${show(convergence.conditionNumber)})`
      : "covariance step failed";
  return (
    [
      `OFV ${show(model.objectiveFunction)}, AIC ${show(model.aic)}, BIC ${show(model.bic)}; ${String(model.estimatedParameters)} estimated parameters; ${covariance}.`,
      parameters,
      ...effects,
      `Residual error: ${residual}.`,
      ...(convergence.warnings.length === 0
        ? []
        : [`Warnings:\n${convergence.warnings.map((w) => `- ${w}`).join("\n")}`]),
      `Files: ${runFiles.join(", ")}`,
    ].join("\n\n") + "\n"
  );
}

function formatComparison(output: CompareModelsOutput): string {
  const { first, second, change, nesting } = output;
  const row = (name: string, pick: (m: typeof first) => number | null, delta: number | null) => [
    name,
    show(pick(first)),
    show(pick(second)),
    show(delta),
  ];
  const parts = [
    `First:  ${first.reference} ${first.label ?? ""}`.trimEnd() + `\n${indent(first.description)}`,
    `Second: ${second.reference} ${second.label ?? ""}`.trimEnd() +
      `\n${indent(second.description)}`,
    table(
      ["", first.reference, second.reference, "Change"],
      [
        row("OFV", (m) => m.objectiveFunction, change.objectiveFunction),
        row("AIC", (m) => m.aic, change.aic),
        row("BIC", (m) => m.bic, change.bic),
        row("Estimated parameters", (m) => m.estimatedParameters, change.estimatedParameters),
      ],
    ),
  ];
  if (nesting === null) {
    parts.push("Not known to be nested, so no likelihood-ratio test.");
  } else {
    const effects = nesting.addedEffects
      .map((e) => `${e.column} on ${e.parameter} (${e.form})`)
      .join(", ");
    const test = nesting.likelihoodRatio;
    parts.push(
      `${nesting.full} is ${nesting.reduced} plus ${effects}: ${String(nesting.degreesOfFreedom)} degrees of freedom.`,
      test === null
        ? "No likelihood-ratio test: a fit gave no objective function."
        : `Likelihood-ratio test: statistic ${show(test.statistic)}, p = ${show(test.pValue)}.`,
    );
  }
  return `${parts.join("\n\n")}\n`;
}

/** "CL~WT (power)": a covariate effect and its form. */
function effectWithForm(effect: { parameter: string; column: string; form: string }): string {
  return `${effect.parameter}~${effect.column} (${effect.form})`;
}

/** A covariate search as the user approves it: the base Model, each effect with its reason, the levels and the most fits. */
export function formatCovariatePreview(preview: CovariateSearchPreview): string {
  const { base } = preview;
  const label = base.label === null ? "" : ` "${base.label}"`;
  const kept =
    base.covariates.length === 0
      ? ""
      : ` It keeps its own ${base.covariates.map((e) => effectWithForm(e)).join(", ")}.`;
  const parts = [
    `Covariate search from Model ${preview.basedOn}${label} (${base.estimation}, OFV ${show(base.objectiveFunction)}).${kept}`,
    "Effects to test:",
    indent(
      table(
        ["Effect", "Form", "Reason"],
        preview.effects.map((e) => [
          `${e.parameter}~${e.column}`,
          e.reference === undefined ? e.form : `${e.form} @${String(e.reference)}`,
          e.reason ?? "(none given)",
        ]),
      ),
    ),
    `Adds an effect while p < ${show(preview.forward)}, then removes one while p ≥ ${show(preview.backward)}. Fits at most ${String(preview.maximumFits)} Models, within ${show(preview.timeLimitMinutes)} minutes.`,
  ];
  if (preview.blockers.length > 0) {
    parts.push("Problems to fix first:", ...preview.blockers.map((b) => `  ${b}`));
  }
  return `${parts.join("\n")}\n`;
}

/** A covariate search's steps as tables, and the Model it selected, by full Model reference. */
function formatCovariateSearch(output: CovariateSearchOutput, run: string): string {
  const reference = (model: string) => resolveInRun(run, model);
  const steps = output.steps.map((step) => {
    const title = `${step.direction === "forward" ? "Forward" : "Backward"} step ${String(step.number)} from ${reference(step.from)}:`;
    const rows = step.tests.map((test) => {
      const lr = test.likelihoodRatio;
      const notes = [
        ...(test.effect === step.chosen
          ? [step.direction === "forward" ? "added" : "removed"]
          : []),
        ...(test.reused ? ["fitted earlier"] : []),
        ...(test.error === null ? [] : [`no test: ${test.error}`]),
      ];
      return [
        test.name,
        reference(test.model),
        show(test.objectiveFunction),
        lr === null ? "" : show(lr.statistic),
        lr === null ? "" : String(lr.degreesOfFreedom),
        lr === null ? "" : show(lr.pValue),
        notes.join("; "),
      ];
    });
    const head = step.direction === "forward" ? "Add" : "Remove";
    return `${title}\n${table([head, "Model", "OFV", "ΔOFV", "df", "p", ""], rows)}`;
  });
  const kept =
    output.selectedEffects.length === 0
      ? "no tested effect"
      : output.selectedEffects.map((e) => effectWithForm(e)).join(", ");
  return (
    [
      `Levels: forward p < ${show(output.forward)}, backward p < ${show(output.backward)}. ΔOFV is the reduced Model's OFV minus the full one's.`,
      ...steps,
      `Selected: ${reference(output.selected)}, with ${kept}. The Current Model is unchanged: choose one with \`pkh select\`.`,
    ].join("\n\n") + "\n"
  );
}

function formatSelection(output: SelectModelOutput): string {
  const previous = output.previous === null ? "" : `Replaces ${output.previous}.\n`;
  return `${previous}Reason: ${output.reason}\nWritten to models/current.json; nothing was deleted.\n`;
}

const covariateSources = {
  none: "the Model uses no covariates",
  dataset: "covariates resampled from the Dataset's subjects",
  stated: "covariates as stated",
} as const;

function percent(value: number): string {
  return `${(100 * value).toFixed(1)}%`;
}

function formatSimulation(output: SimulateRegimenOutput): string {
  const { model, settings, units } = output;
  const replicates =
    settings.replicates === null ? "" : ` × ${String(settings.replicates)} replicates`;
  const excluded =
    settings.excludedSubjects === 0
      ? ""
      : ` ${String(settings.excludedSubjects)} Dataset subjects with a missing covariate were not resampled.`;
  const parts = [
    `Model ${model.reference}${model.label === null ? "" : ` ${model.label}`}: ${model.description}`,
    `${String(settings.subjects)} subjects${replicates}, seed ${String(settings.seed)}; ${covariateSources[settings.covariates]}; no residual error.${excluded}`,
    table(
      ["Regimen", "Doses", "Description"],
      output.regimens.map((r) => [r.name, String(r.doses), r.description]),
    ),
  ];
  const targets = output.regimens[0]?.targets ?? [];
  targets.forEach((target, index) => {
    const rows = output.regimens.flatMap((regimen) => {
      const result = regimen.targets[index];
      if (result === undefined) return [];
      const exposure = result.exposure;
      return result.attainment.map((a, row) => [
        row === 0 ? regimen.name : "",
        a.mic === null ? "" : `${show(a.mic.value)} ${a.mic.unit}`,
        percent(a.probability),
        a.interval === null ? "–" : `${percent(a.interval.lower)}–${percent(a.interval.upper)}`,
        exposure === null || row > 0
          ? ""
          : `${exposure.metric} ${show(exposure.p50)} (${show(exposure.p5)}–${show(exposure.p95)}) ${exposure.unit}`,
      ]);
    });
    const hasMic = rows.some((row) => row[1] !== "");
    const uncertain = settings.replicates !== null;
    const header = ["Regimen", "MIC", "PTA", "PTA 5th–95th", "Exposure median (5th–95th)"];
    const keep = (_: string, column: number) =>
      (column !== 1 || hasMic) && (column !== 3 || uncertain);
    parts.push(
      `Target ${target.name}: ${target.description}\n` +
        table(
          header.filter(keep),
          rows.map((row) => row.filter(keep)),
        ),
    );
  });
  if (output.warnings.length > 0) {
    parts.push(`Warnings:\n${output.warnings.map((w) => `- ${w}`).join("\n")}`);
  }
  parts.push(
    `Concentration percentiles over time: ${output.bands} (time in ${units.time}, concentrations in ${units.concentration}).`,
    "Not for clinical use.",
  );
  return `${parts.join("\n\n")}\n`;
}

const quantityText = (q: { value: number; unit: string }) => `${show(q.value)} ${q.unit}`;

/** One patient's Dosing Ranges, and whether the Models agree; formatRun puts the label first (D2). */
function formatDose(output: IndividualizeDoseOutput): string {
  const parts = [
    `Targets:\n${output.targets.map((t) => `- ${t.name}: ${t.description}\n  Source: ${t.source.citation}`).join("\n")}`,
  ];
  if (output.selection.leftOut.length > 0) {
    parts.push(
      `Published Models left out:\n${output.selection.leftOut.map((m) => `- ${m.id}: ${m.reason}`).join("\n")}`,
    );
  }
  for (const model of output.models) {
    const approach =
      model.approach === "bayesian"
        ? `Bayesian, from ${String(model.levels)} level${model.levels === 1 ? "" : "s"}`
        : "a priori, from covariates alone";
    const lines = [
      `${model.id}: ${model.title} (${approach})`,
      `  Source: ${model.source}`,
      ...model.covariates.map(
        (c) =>
          `  Covariate ${c.name} ${show(c.value)}${c.unit === null ? "" : ` ${c.unit}`}, from ${c.from}`,
      ),
      ...model.defaults.map(
        (d) => `  Default for ${d.input}: ${JSON.stringify(d.value)} ("${d.words}", ${d.location})`,
      ),
      ...model.extrapolation.map((w) => `  Extrapolated: ${w}`),
      table(
        ["Parameter", "Typical", "Patient", "Unit"],
        model.parameters.map((p) => [
          `${p.name} (${p.description})`,
          show(p.typical),
          show(p.individual),
          p.unit,
        ]),
      ),
    ];
    if (model.fit.length > 0) {
      lines.push(
        `Levels:\n${table(
          ["Time", "Observed", "Individual", "Typical", "Unit"],
          model.fit.map((l) => [
            `day ${String(l.time.day)} ${l.time.clock}`,
            l.observed === null ? `< ${show(l.belowLimit)}` : show(l.observed),
            show(l.individual),
            show(l.typical),
            l.unit,
          ]),
        )}`,
      );
    }
    for (const interval of model.intervals) {
      const every = `Every ${quantityText(interval.interval)}`;
      const row = (d: (typeof interval.range)[number]) => [
        quantityText(d.dose),
        quantityText(d.infusionDuration),
        d.exposure
          .map(
            (e) =>
              `${e.target} ${show(e.value)}${e.unit === null ? "" : ` ${e.unit}`} (${e.status})`,
          )
          .join("; "),
        d.probability === null ? "" : `${show(100 * d.probability)}%`,
      ];
      const header = ["Dose", "Infusion", "Exposure at steady state", "P(all targets)"];
      if (interval.range.length > 0) {
        lines.push(`${every}: Dosing Range\n${table(header, interval.range.map(row))}`);
      } else {
        const nearest = [interval.nearest?.below, interval.nearest?.above].filter(
          (d) => d !== null && d !== undefined,
        );
        lines.push(
          `${every}: no dose on the grid meets every target. The nearest doses:\n${table(header, nearest.map(row))}`,
        );
      }
    }
    lines.push(...model.warnings.map((w) => `  Warning: ${w}`));
    parts.push(lines.join("\n"));
  }
  if (output.agreement !== null) {
    parts.push(
      `Do the Models agree?\n${output.agreement
        .map((a) => `- Every ${quantityText(a.interval)}: ${a.description}`)
        .join("\n")}`,
    );
  }
  if (output.warnings.length > 0) {
    parts.push(`Warnings:\n${output.warnings.map((w) => `- ${w}`).join("\n")}`);
  }
  return `${parts.join("\n\n")}\n`;
}

/** The library, or one drug's targets, Regimens and Published Models. */
function formatLibrary(output: PublishedModelsOutput): string {
  const { drug } = output;
  if (drug === null) {
    return `${table(
      ["Drug", "Published Models"],
      output.drugs.map((d) => [d.drug, d.models.join(", ")]),
    )}\nShow a drug's Published Models with \`pkh library <drug>\`.\n`;
  }
  const parts = [
    `${drug.name} (${drug.route})`,
    `Targets:\n${drug.targets.map((t) => `- ${t.description}${t.note === undefined ? "" : `. ${t.note}`}\n  Source: ${t.source.citation}`).join("\n")}`,
    `Practical Regimens: every ${drug.regimens.intervals.join(", ")}; ${drug.regimens.doses}; ${drug.regimens.infusion}.`,
  ];
  for (const model of drug.models) {
    const lines = [
      `${model.id}: ${model.title}`,
      `  Source: ${model.source.citation}`,
      `  Population: ${model.population.description}`,
      ...model.population.excluded.map((e) => `    Not studied: ${e}`),
      ...model.population.ranges.map((r) => `    Range: ${r}`),
      `  Inputs: ${model.inputs.join(", ")}`,
      ...model.covariates.map((c) => `  Covariate ${c}`),
      ...model.parameters.map((p) => `  Parameter ${p}`),
      ...model.defaults.map(
        (d) => `  Default for ${d.input}: ${JSON.stringify(d.value)} ("${d.words}", ${d.location})`,
      ),
    ];
    const reproduced = drug.reproduced;
    lines.push(
      `  Paper results it reproduces:\n${table(
        reproduced
          ? ["Result", "Paper", "Computed", "Tolerance", "Reproduced"]
          : ["Result", "Paper", "Tolerance"],
        model.reproduces.map((r) => {
          const paper = `${show(r.expected.value)} ${r.expected.unit}`;
          const tolerance = `${show(100 * r.tolerance)}%`;
          return reproduced
            ? [
                r.description,
                paper,
                show(r.computed ?? null),
                tolerance,
                r.passed === true ? "yes" : "NO",
              ]
            : [r.description, paper, tolerance];
        }),
      )}`,
    );
    parts.push(lines.join("\n"));
  }
  parts.push("Not for clinical use.");
  return `${parts.join("\n\n")}\n`;
}

/**
 * How a successful Run's output is shown on the command line; empty for Tools
 * without a format. The output must match the Tool's current output schema:
 * a Run fresh from the runner, or one recorded by the same Tool version.
 */
export function formatOutput(run: RunRecord): string {
  switch (run.tool.name) {
    case "import-dataset":
      return formatImport(run.output as ImportDatasetOutput);
    case "profile-dataset":
      return formatProfile(run.output as DatasetProfile);
    case "profile-file":
      return formatFileProfile(run.output as FileProfile);
    case "nca":
      return formatNca(run.output as NcaOutput);
    case "diagnose-model":
      return formatDiagnosis(run.id, run.output as DiagnoseModelOutput);
    case "fit-model":
      return formatFit(run.output as FitModelOutput, run.runFiles);
    case "compare-models":
      return formatComparison(run.output as CompareModelsOutput);
    case "covariate-search":
      return formatCovariateSearch(run.output as CovariateSearchOutput, run.id);
    case "select-model":
      return formatSelection(run.output as SelectModelOutput);
    case "simulate-regimen":
      return formatSimulation(run.output as SimulateRegimenOutput);
    case "published-models":
      return formatLibrary(run.output as PublishedModelsOutput);
    case "individualize-dose":
      return formatDose(run.output as IndividualizeDoseOutput);
    case "report": {
      const { files } = run.output as ReportOutput;
      return `HTML (self-contained): ${files.html}\nMarkdown: ${files.markdown}\nPlots: ${files.figures.join(", ")}\n`;
    }
    default:
      return "";
  }
}

/** How a successful Run is shown on the command line. Outputs were validated by the runner. */
export function formatRun(run: RunRecord): string {
  // A dose output starts with its label, before anything else (D2).
  const label =
    run.tool.name === "individualize-dose"
      ? `${(run.output as IndividualizeDoseOutput).label}.\n\n`
      : "";
  return `${label}Run ${run.id} ${run.tool.name}: ${run.summary}\n\n${formatOutput(run)}`;
}
