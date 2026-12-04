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
    const { subjects, doses, observations, columns } = preview.dataset;
    parts.push(
      "",
      `Dataset to write: ${String(subjects)} subjects, ${String(doses)} doses, ${String(observations)} observations.`,
      `Columns: ${describeColumns(columns)}`,
    );
  }
  return `${parts.join("\n")}\n`;
}

function formatImport(output: ImportDatasetOutput): string {
  return `Columns: ${describeColumns(output.columns)}\nOriginal file fingerprint: ${output.sourceFingerprint}\n`;
}

function formatNca(output: NcaOutput): string {
  const { units } = output;
  return `${table(
    ["ID", `Cmax (${units.cmax})`, `Tmax (${units.tmax})`, `AUClast (${units.auclast})`],
    output.subjects.map((s) => [String(s.id), show(s.cmax), show(s.tmax), show(s.auclast)]),
  )}\n`;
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
