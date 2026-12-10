// summary.md: one section per results file, each Dataset and mode as a row
// with the median, fewest and most seconds of its samples, judged against the
// target by its median. Timing statistics are benchmark bookkeeping, not
// pharmacometric numbers, so they are computed here rather than in R.
import { describeSetup, runHeading } from "../../machine/index.ts";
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
  const target = results.targetSeconds;
  const rows = responseTimeRows(results);
  const over = rows.filter((r) => !r.within);
  return [
    `## ${runHeading(results.startedAt, results.environment)}`,
    "",
    describeSetup(results.environment, results.versions, [`nca Tool ${results.versions.nca}`]),
    "",
    `| Dataset | Subjects | Mode | Samples | Median (s) | Min (s) | Max (s) | Within ${String(target)} s |`,
    "|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => {
      const cells = [
        r.dataset,
        r.subjects === null ? "?" : String(r.subjects),
        r.mode,
        String(r.samples),
        r.median,
        r.min,
        r.max,
        r.within ? "yes" : "no",
      ];
      return `| ${cells.join(" | ")} |`;
    }),
    "",
    over.length === 0
      ? `Every median is within the ${String(target)} s target.`
      : `Over the ${String(target)} s target: ${over.map((r) => `${r.dataset} ${r.mode} (median ${r.median} s)`).join(", ")}.`,
    "",
  ];
}

/** One Dataset and mode of a results file: its samples' median, fewest and most seconds, and whether the median is within the target. */
export interface ResponseTimeRow {
  readonly dataset: string;
  /** null when the file does not list the Dataset. */
  readonly subjects: number | null;
  readonly mode: Measurement["mode"];
  readonly samples: number;
  /** Seconds to two decimals. */
  readonly median: string;
  readonly min: string;
  readonly max: string;
  readonly within: boolean;
}

export function responseTimeRows(results: ResponseTimeResults): ResponseTimeRow[] {
  return results.measurements.map((measurement) => {
    const dataset = results.datasets.find((d) => d.name === measurement.dataset);
    const samples = [...measurement.samplesMs].sort((a, b) => a - b);
    const medianMs = median(samples);
    return {
      dataset: measurement.dataset,
      subjects: dataset?.subjects ?? null,
      mode: measurement.mode,
      samples: samples.length,
      median: seconds(medianMs),
      min: seconds(samples[0] ?? Number.NaN),
      max: seconds(samples.at(-1) ?? Number.NaN),
      within: medianMs <= results.targetSeconds * 1000,
    };
  });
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
