import type { ImportDatasetOutput, NcaOutput, RunRecord } from "@pkh/core";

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

function formatImport(output: ImportDatasetOutput): string {
  const columns = output.columns.map((c) => (c.unit === null ? c.name : `${c.name} (${c.unit})`));
  return `Columns: ${columns.join(", ")}\nOriginal file fingerprint: ${output.sourceFingerprint}\n`;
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
