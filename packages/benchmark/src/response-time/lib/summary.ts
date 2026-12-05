// summary.md: one section per results file, each Dataset and mode as a row
// with the median, fewest and most seconds of its samples, judged against the
// target by its median. Timing statistics are benchmark bookkeeping, not
// pharmacometric numbers, so they are computed here rather than in R.
import type { Measurement, ResponseTimeResults } from "./results.ts";

export function responseTimeMarkdown(files: readonly ResponseTimeResults[]): string {
  return [
    "# NCA response times",
    "",
    "Written by `pnpm benchmark:response-time` from the results files in this folder; do not edit by hand. Each sample is one NCA through core's Tool runner, from the call to the recorded Run. **Cold**: R starts and loads its packages inside the call, as `pkh nca` does. **Background**: the first call of a warm runner, as a chat opens one, whose R started in the background during a 5 s pause. **Warm**: R was already running. A row is within the target when its median is.",
    "",
    ...files.flatMap(section),
  ].join("\n");
}

function section(results: ResponseTimeResults): string[] {
  const { os, machine, node } = results.environment;
  const { versions } = results;
  const software = [
    `pk-harness ${versions.pkh}${versions.commit === null ? "" : ` (${versions.commit})`}`,
    `nca Tool ${versions.nca}`,
    ...(versions.r === null
      ? []
      : [
          `R ${versions.r.version}`,
          ...Object.entries(versions.r.packages).map(([name, version]) => `${name} ${version}`),
        ]),
    `Node ${node}`,
  ];
  const target = results.targetSeconds;
  const rows = results.measurements.map((measurement) => row(results, measurement));
  const over = rows.filter((r) => !r.within);
  return [
    `## ${results.startedAt.slice(0, 16).replace("T", " ")} UTC: ${os.platform} ${os.release} ${machine.arch}`,
    "",
    `${machine.cpu}, ${String(machine.cpus)} CPUs, ${String(machine.memoryGiB)} GiB. ${software.join(", ")}.`,
    "",
    `| Dataset | Subjects | Mode | Samples | Median (s) | Min (s) | Max (s) | Within ${String(target)} s |`,
    "|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => r.line),
    "",
    over.length === 0
      ? `Every median is within the ${String(target)} s target.`
      : `Over the ${String(target)} s target: ${over.map((r) => `${r.label} (median ${r.median} s)`).join(", ")}.`,
    "",
  ];
}

function row(results: ResponseTimeResults, measurement: Measurement) {
  const dataset = results.datasets.find((d) => d.name === measurement.dataset);
  const samples = [...measurement.samplesMs].sort((a, b) => a - b);
  const medianMs = median(samples);
  const within = medianMs <= results.targetSeconds * 1000;
  const median_ = seconds(medianMs);
  const cells = [
    measurement.dataset,
    dataset === undefined ? "?" : String(dataset.subjects),
    measurement.mode,
    String(samples.length),
    median_,
    seconds(samples[0] ?? Number.NaN),
    seconds(samples.at(-1) ?? Number.NaN),
    within ? "yes" : "no",
  ];
  return {
    line: `| ${cells.join(" | ")} |`,
    within,
    label: `${measurement.dataset} ${measurement.mode}`,
    median: median_,
  };
}

/** The middle sample, or the mean of the middle two, of sorted samples. */
function median(sorted: readonly number[]): number {
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? Number.NaN;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? Number.NaN) + upper) / 2;
}

/** Milliseconds as seconds to two decimals, rounded half up. */
function seconds(ms: number): string {
  return (Math.round(ms / 10) / 100).toFixed(2);
}
