import type { ImportDatasetOutput, ImportDatasetPreview, NcaOutput, RunRecord } from "@pkh/core";

const display = new Intl.NumberFormat("en", { maximumSignificantDigits: 5, useGrouping: false });

/** Show a value to people: at most 5 significant digits. The Run keeps full precision. */
function show(value: number | null): string {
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

function indent(text: string): string {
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
type NcaParameter = keyof NcaOutput["units"];

function formatFlags(subject: NcaSubject, criteria: NcaOutput["fitCriteria"]): string {
  const text: Record<NcaSubject["flags"][number], string> = {
    "lambda-z-not-estimated": "λz not estimated",
    "adj-r-squared-low": `adj. R² < ${show(criteria.minAdjRSquared)}`,
    "span-ratio-short": `span ratio < ${show(criteria.minSpanRatio)}`,
    "auc-extrapolation-high": `AUC%extrap > ${show(criteria.maxAucPctExtrap)}%`,
  };
  return subject.flags.map((flag) => text[flag]).join("; ");
}

function formatNca(output: NcaOutput): string {
  const { units, labels } = output;
  const parameters: readonly (readonly [NcaParameter, string])[] = [
    ["cmax", "Cmax"],
    ["tmax", "Tmax"],
    ["auclast", "AUClast"],
    ["aucinf", "AUCinf"],
    ["aucPctExtrap", "AUC%extrap"],
    ["halfLife", "t½"],
    ["lambdaZ", "λz"],
    ["cl", labels.cl],
    ["vz", labels.vz],
  ];
  const named = (parameter: NcaParameter, name: string) => `${name} (${units[parameter]})`;
  const results = table(
    ["ID", ...parameters.map(([parameter, name]) => named(parameter, name))],
    output.subjects.map((s) => [
      String(s.id),
      ...parameters.map(([parameter]) => show(s[parameter])),
    ]),
  );
  const fits = table(
    ["ID", "λz points", `Fit from–to (${units.tmax})`, "Adj. R²", "Span ratio", "Flags"],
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
    parameters.map(([parameter, name]) => {
      const stats = output.summary[parameter];
      return [
        named(parameter, name),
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
      ];
    }),
  );
  const method = output.aucMethod === "linear" ? "linear trapezoidal" : "linear-up/log-down";
  return (
    [
      `Route: ${output.route}. AUC method: ${method}. Times are after the dose.`,
      results,
      `Terminal phase (λz) fits:\n${fits}`,
      `Summary across subjects:\n${summary}`,
    ].join("\n\n") + "\n"
  );
}

/** How a successful Run is shown on the command line. Outputs were validated by the runner. */
export function formatRun(run: RunRecord): string {
  const heading = `Run ${run.id} ${run.tool.name}: ${run.summary}\n\n`;
  switch (run.tool.name) {
    case "import-dataset":
      return heading + formatImport(run.output as ImportDatasetOutput);
    case "nca":
      return heading + formatNca(run.output as NcaOutput);
    default:
      return heading;
  }
}
