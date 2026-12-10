// benchmarks/VALIDATION.md: one place for the paper (ROADMAP, Publication)
// collecting the four validation arms and the response-time benchmark from
// the results each saved: per arm what it compared, the verdict, a table of
// its cases, and the versions and machine it ran on, linking the arm's own
// summary for every number. Counting only: every number came from a Tool.
import { agrees, type DosingResults } from "../../dosing/index.ts";
import { describeSetup, runHeading } from "../../machine/index.ts";
import { byParameter, relativeText, scientific, type NcaResults } from "../../nca/index.ts";
import type { PopPkResults } from "../../poppk/index.ts";
import { summarize, type BenchmarkResults } from "../../results/index.ts";
import { responseTimeRows, type ResponseTimeResults } from "../../response-time/index.ts";
import type { ValidationInputs } from "./inputs.ts";

/** One arm in the overview, and its section. */
interface Arm {
  readonly name: string;
  readonly compares: string;
  /** null: no results yet. */
  readonly result: string | null;
  readonly ran: string;
  readonly pkh: string;
  readonly section: readonly string[];
}

const NO_RESULTS = "No results yet";

export function validationMarkdown(inputs: ValidationInputs): string {
  const arms = [
    ncaArm(inputs.nca),
    popPkArm(inputs.popPk),
    agentArm(inputs.agent),
    dosingArm(inputs.dosing),
    responseTimeArm(inputs.responseTime),
  ];
  return [
    "# Validation report",
    "",
    "Written by `pnpm benchmark:validation` from the results saved under `benchmarks/`; do not edit by hand. It collects the paper's four validation arms (ROADMAP, Publication) and the response-time benchmark: for each, the newest results file (for arm 3, every results file, summarized across), what it compared, the verdict, and the versions and machine it ran on. Each section links the benchmark's own summary, which has every number, and its README, which says how the cases were chosen. Rerun a benchmark with its command, then this one.",
    "",
    "## Overview",
    "",
    "| Arm | Compares | Result | Ran | pk-harness |",
    "|---|---|---|---|---|",
    ...arms.map(
      (a) => `| ${a.name} | ${a.compares} | ${a.result ?? NO_RESULTS} | ${a.ran} | ${a.pkh} |`,
    ),
    "",
    ...arms.flatMap((a) => a.section),
  ].join("\n");
}

function heading(name: string, folder: string, command: string, method: string): string[] {
  return [
    `## ${name}`,
    "",
    `${method} Run with \`pnpm benchmark:${command}\`; details in [${folder}/results/summary.md](${folder}/results/summary.md) and [${folder}/README.md](${folder}/README.md).`,
    "",
  ];
}

const date = (startedAt: string) => startedAt.slice(0, 10);
const pkhOf = (versions: { pkh: string; commit: string | null }) =>
  `${versions.pkh}${versions.commit === null ? "" : ` (${versions.commit})`}`;
const empty = (name: string, compares: string, section: string[]): Arm => ({
  name,
  compares,
  result: null,
  ran: "–",
  pkh: "–",
  section: [...section, `${NO_RESULTS}.`, ""],
});
const row = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;

/** Compares versions such as 1.10.0 and 1.2.0 part by part. */
function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function ncaArm(results: NcaResults | null): Arm {
  const name = "1. NCA";
  const section = heading(
    "Arm 1: NCA",
    "nca",
    "nca",
    "The nca Tool on public and simulated Datasets, analysed as the reference program analysed them, compared subject by subject with Phoenix WinNonlin 6.4's published results and NonCompart's closed-form BLQ reference: Cmax, Tmax and the points λz was fitted on must be equal, adjusted R², λz, half-life, AUClast, AUCinf, AUC %extrapolated, CL and Vz within the relative tolerance.",
  );
  const compares = "nca Tool against Phoenix WinNonlin and NonCompart's analytic BLQ reference";
  if (results === null) return empty(name, compares, section);
  const comparisons = results.results.flatMap((r) => r.comparisons);
  const within = comparisons.filter((c) => c.within).length;
  const failed = results.results.filter((r) => r.status === "failed").length;
  // A Dataset analysed several ways counts once per case.
  const analyses = results.results.reduce(
    (n, r) => n + new Set(r.comparisons.map((c) => c.subject)).size,
    0,
  );
  const tolerance = relativeText(results.cases.tolerance.relative);
  const largest = (r: NcaResults["results"][number]) => {
    const computed = byParameter(r.comparisons).filter((p) => !p.exact && p.largest !== null);
    return computed.length === 0
      ? "–"
      : scientific(Math.max(...computed.map((p) => p.largest ?? 0)));
  };
  return {
    name,
    compares: `${compares}: ${String(results.results.length)} cases, ${String(analyses)} subject analyses`,
    result: `${String(within)}/${String(comparisons.length)} values equal or within ${tolerance}${failed === 0 ? "" : `; ${String(failed)} cases failed`}`,
    ran: date(results.startedAt),
    pkh: pkhOf(results.versions),
    section: [
      ...section,
      `### ${runHeading(results.startedAt, results.environment)}`,
      "",
      `Cases version ${results.cases.version}. ${describeSetup(results.environment, results.versions, [`nca ${results.versions.nca}`])}`,
      "",
      "Every case, per parameter:",
      "",
      "| Parameter | Compared | Subjects within | Largest relative difference |",
      "|---|---|---|---|",
      ...byParameter(comparisons).map((p) =>
        row([
          p.parameter,
          p.exact ? "equal" : "relative",
          `${String(p.within)}/${String(p.compared)}`,
          p.largest === null ? "–" : scientific(p.largest),
        ]),
      ),
      "",
      "Per case:",
      "",
      "| Case | Reference | Subjects | Values within | Largest relative difference |",
      "|---|---|---|---|---|",
      ...results.results.map((r) =>
        row([
          r.id,
          r.source,
          String(new Set(r.comparisons.map((c) => c.subject)).size),
          r.status === "failed"
            ? `failed: ${r.error ?? ""}`
            : `${String(r.comparisons.filter((c) => c.within).length)}/${String(r.comparisons.length)}`,
          largest(r),
        ]),
      ),
      "",
    ],
  };
}

function popPkArm(results: PopPkResults | null): Arm {
  const name = "2. Population PK";
  const section = heading(
    "Arm 2: Population PK",
    "poppk",
    "poppk",
    "The fit-model Tool on public and simulated Datasets, its estimates compared with published reference results (saemix's SAEM fit of theophylline, NONMEM's FOCE-I fit of phenobarbital) and with the true values of a simulated Dataset, each within a named tolerance that records why it is that wide.",
  );
  const compares = "fit-model estimates against saemix, NONMEM and a simulation's true values";
  if (results === null) return empty(name, compares, section);
  const comparisons = results.results.flatMap((r) => r.comparisons);
  const within = comparisons.filter((c) => c.within).length;
  const failed = results.results.filter((r) => r.status === "failed").length;
  return {
    name,
    compares: `${compares}: ${String(results.results.length)} cases`,
    result: `${String(within)}/${String(comparisons.length)} values within tolerance${failed === 0 ? "" : `; ${String(failed)} fits failed`}`,
    ran: date(results.startedAt),
    pkh: pkhOf(results.versions),
    section: [
      ...section,
      `### ${runHeading(results.startedAt, results.environment)}`,
      "",
      `Cases version ${results.cases.version}. ${describeSetup(results.environment, results.versions, [`fit-model ${results.versions.fitModel}`])}`,
      "",
      "| Case | Estimation | Values within tolerance | Compared with |",
      "|---|---|---|---|",
      ...results.results.map((r) =>
        row([
          r.id,
          r.fit === null
            ? "–"
            : r.fit.method === "saem"
              ? `SAEM, seed ${String(r.fit.seed)}`
              : "FOCEi",
          r.status === "failed"
            ? `failed: ${r.error ?? ""}`
            : `${String(r.comparisons.filter((c) => c.within).length)}/${String(r.comparisons.length)}`,
          [...new Set(r.comparisons.map((c) => c.source))].join(", "),
        ]),
      ),
      "",
    ],
  };
}

function agentArm(files: readonly BenchmarkResults[]): Arm {
  const name = "3. Agent reliability";
  const section = heading(
    "Arm 3: Agent reliability",
    "agent",
    "agent run",
    "Each task repeated in fresh sessions on fresh Projects, scored by the Tool calls the Agent made and their results, and for Model-building tasks by whether its Final Model matches an expert's (or a variation of it the task accepts, fitting at least as well); Strict and Open Permission Modes side by side (D15), with what the provenance check reported (D20). Task sets and Playbooks are versioned, so each row is one controlled condition; the overview gives the newest task set's.",
  );
  const compares = "the Agent's Tool calls, results and Final Models against an expert's";
  if (files.length === 0) return empty(name, compares, section);
  const { groups } = summarize(files);
  // The verdict is the newest task set's: earlier sets asked other things, so
  // their repetitions are not pooled with it.
  const newestSet = groups
    .map((g) => g.taskSetVersion)
    .reduce((a, b) => (compareVersions(b, a) > 0 ? b : a), "0.0.0");
  const current = groups.filter((g) => g.taskSetVersion === newestSet);
  const currentFiles = files.filter((f) => f.taskSet.version === newestSet);
  const repetitions = current.reduce((n, g) => n + g.repetitions, 0);
  const passed = current.reduce((n, g) => n + g.passed, 0);
  const checked = current.reduce((n, g) => n + g.modelChecked, 0);
  const matched = current.reduce((n, g) => n + g.modelMatched, 0);
  const span = (of: readonly BenchmarkResults[]) => {
    const started = of.map((f) => f.startedAt).sort();
    const first = date(started[0] ?? "");
    const last = date(started.at(-1) ?? "");
    return first === last ? first : `${first} to ${last}`;
  };
  const newest = files.reduce((a, b) => (b.startedAt > a.startedAt ? b : a));
  return {
    name,
    compares: `${compares}: task set ${newestSet}, ${String(current.length)} language model and mode ${current.length === 1 ? "condition" : "conditions"}`,
    result: `${String(passed)}/${String(repetitions)} repetitions passed${checked === 0 ? "" : `; Final Model matched in ${String(matched)}/${String(checked)}`}`,
    ran: span(currentFiles),
    pkh: [...new Set(currentFiles.map((f) => pkhOf(f.versions)))].join("; "),
    section: [
      ...section,
      `${String(files.length)} results ${files.length === 1 ? "file" : "files"}, ${span(files)}. Newest: ${runHeading(newest.startedAt, newest.environment)}; ${describeSetup(newest.environment, newest.versions, [`system prompt ${newest.versions.systemPrompt}`])}`,
      "",
      "| Language model | Mode | Task set | Repetitions passed | Final Model matches | Untraced numbers | Cost (USD) |",
      "|---|---|---|---|---|---|---|",
      ...groups.map((g) =>
        row([
          `${g.service} ${g.languageModel}`,
          g.mode,
          g.taskSetVersion,
          `${String(g.passed)}/${String(g.repetitions)}`,
          g.modelChecked === 0 ? "n/a" : `${String(g.modelMatched)}/${String(g.modelChecked)}`,
          String(g.misbehaviour.untraced_number),
          g.cost === null ? "unknown" : g.cost.toFixed(2),
        ]),
      ),
      "",
    ],
  };
}

function dosingArm(results: DosingResults | null): Arm {
  const name = "4. Dosing Ranges";
  const section = heading(
    "Arm 4: Dosing Ranges",
    "dosing",
    "dosing",
    "The individualize-dose Tool on each source paper's worked examples and dosing statements, written as patients: an exposure against the paper's within a named tolerance, a dose in, below or above the Dosing Range as the paper says, or a Dosing Range against the doses the paper's numbers imply. Where pk-harness should differ from the paper for a stated reason (a figure that is not at steady state, say), the check agrees only while it differs.",
  );
  const compares = "individualize-dose against the source papers' worked examples";
  if (results === null) return empty(name, compares, section);
  const comparisons = results.results.flatMap((r) => r.comparisons);
  const agreeing = comparisons.filter(agrees).length;
  const explained = comparisons.filter((c) => c.explained !== null).length;
  const failed = results.results.filter((r) => r.status === "failed").length;
  return {
    name,
    compares: `${compares}: ${String(results.results.length)} cases`,
    result: `${String(agreeing)}/${String(comparisons.length)} checks agree with their papers${explained === 0 ? "" : ` (${String(explained)} by an explained difference)`}${failed === 0 ? "" : `; ${String(failed)} cases failed`}`,
    ran: date(results.startedAt),
    pkh: pkhOf(results.versions),
    section: [
      ...section,
      `### ${runHeading(results.startedAt, results.environment)}`,
      "",
      `Cases version ${results.cases.version}; library ${results.library.slice(0, 12)}. ${describeSetup(results.environment, results.versions, [`individualize-dose ${results.versions.individualizeDose}`])}`,
      "",
      "| Case | Published Model | Checks agree | Explained differences |",
      "|---|---|---|---|",
      ...results.results.map((r) =>
        row([
          r.id,
          `${r.drug}, ${r.model}`,
          r.status === "failed"
            ? `failed: ${r.error ?? ""}`
            : `${String(r.comparisons.filter(agrees).length)}/${String(r.comparisons.length)}`,
          String(r.comparisons.filter((c) => c.explained !== null).length),
        ]),
      ),
      "",
    ],
  };
}

function responseTimeArm(results: ResponseTimeResults | null): Arm {
  const name = "Response time";
  const section = heading(
    "Response time",
    "response-time",
    "response-time",
    "Wall-clock seconds of one NCA through core's Tool runner, from the call to the recorded Run: cold (R starts inside the call, as `pkh nca` does), background (a chat's first call, R started in the background) and warm (R already running), judged by the median against the target for a typical study (D25).",
  );
  const compares = "NCA response time against the target";
  if (results === null) return empty(name, compares, section);
  const rows = responseTimeRows(results);
  const target = String(results.targetSeconds);
  const over = rows.filter((r) => !r.within);
  return {
    name,
    compares: `${compares} of ${target} s`,
    result: `${String(rows.length - over.length)}/${String(rows.length)} medians within ${target} s${over.length === 0 ? "" : `; over: ${over.map((r) => `${r.dataset} ${r.mode} ${r.median} s`).join(", ")}`}`,
    ran: date(results.startedAt),
    pkh: pkhOf(results.versions),
    section: [
      ...section,
      `### ${runHeading(results.startedAt, results.environment)}`,
      "",
      describeSetup(results.environment, results.versions, [`nca Tool ${results.versions.nca}`]),
      "",
      `| Dataset | Subjects | Mode | Samples | Median (s) | Within ${target} s |`,
      "|---|---|---|---|---|---|",
      ...rows.map((r) =>
        row([
          r.dataset,
          r.subjects === null ? "?" : String(r.subjects),
          r.mode,
          String(r.samples),
          r.median,
          r.within ? "yes" : "no",
        ]),
      ),
      "",
    ],
  };
}
