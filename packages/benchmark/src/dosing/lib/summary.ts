// summary.md: the newest results file as tables, one per case, each check
// beside pk-harness's answer with the difference, the tolerance and whether
// it is within, the patient as the Model saw them and its warnings, how each
// expected value follows from its paper; then the sources and every
// tolerance with its reason.
import { agrees, type Comparison, type Measure } from "./judge.ts";
import { caseAgrees, type DosingCaseResult, type DosingResults } from "./results.ts";

export function dosingMarkdown(results: DosingResults): string {
  const { os, machine, node } = results.environment;
  const { versions } = results;
  const software = [
    `pk-harness ${versions.pkh}${versions.commit === null ? "" : ` (${versions.commit})`}`,
    `individualize-dose ${versions.individualizeDose}`,
    ...(versions.r === null
      ? []
      : [
          `R ${versions.r.version}`,
          ...Object.entries(versions.r.packages).map(([name, version]) => `${name} ${version}`),
        ]),
    `Node ${node}`,
  ];
  const disagree = results.results.filter((r) => !caseAgrees(r));
  const explained = results.results
    .flatMap((r) => r.comparisons)
    .filter((c) => c.explained !== null);
  return [
    "# Dose individualization validation (validation arm 4)",
    "",
    "Written by `pnpm benchmark:dosing` from the newest results file in this folder; do not edit by hand. Each case is a source paper's worked example or dosing statement written as an `individualize-dose` input and run through core's Tool runner, then each check is judged: an exposure against the paper's, within a named tolerance; a dose in, below or above the Dosing Range as the paper says; or a Dosing Range against the doses the paper's numbers imply, which it must hold when clearly inside them and must not hold when clearly outside, by the tolerance. Where the case explains why pk-harness differs from the paper (a figure that is not at steady state, say), the check agrees only while it is outside its tolerance, and the explanation is printed under the table. The cases are `../cases.json`; `../README.md` says how they were chosen.",
    "",
    `## ${results.startedAt.slice(0, 16).replace("T", " ")} UTC: ${os.platform} ${os.release} ${machine.arch}`,
    "",
    `Cases version ${results.cases.version}; library ${results.library.slice(0, 12)}. ${machine.cpu}, ${String(machine.cpus)} CPUs, ${String(machine.memoryGiB)} GiB. ${software.join(", ")}.`,
    "",
    disagree.length === 0
      ? `Every check agrees with its paper: ${explained.length === 0 ? "every one within its tolerance." : `within its tolerance, or outside it for the reason the case gives (${String(explained.length)}, marked "no, explained").`}`
      : `Disagreeing with a paper or failed: ${disagree.map((r) => r.id).join(", ")}.`,
    "",
    ...results.results.flatMap(caseSection),
    "## Sources",
    "",
    ...Object.entries(results.cases.sources).map(
      ([name, s]) => `- **${name}**: ${s.citation} ${s.url}`,
    ),
    "",
    "## Tolerances",
    "",
    ...Object.entries(results.cases.tolerances).map(([name, t]) => {
      const { reason, ...size } = t;
      const [kind, value] = Object.entries(size)[0] ?? ["", ""];
      return `- **${name}** (${kind} ${String(value)}): ${String(reason)}`;
    }),
    "",
  ].join("\n");
}

function caseSection(result: DosingCaseResult): string[] {
  const head = [
    `### ${result.id}`,
    "",
    `${result.description} ${result.drug}, \`${result.model}\`.`,
    "",
  ];
  if (result.status === "failed" || result.patient === null) {
    return [...head, `**Failed**: ${result.error ?? "no reason recorded"}`, ""];
  }
  const { patient } = result;
  const covariates = patient.covariates
    .map((c) => `${c.name} ${number(c.value)}${c.unit === null ? "" : ` ${c.unit}`}`)
    .join(", ");
  const parameters = patient.parameters
    .map((p) => `${p.name} ${number(p.typical)} ${p.unit}`)
    .join(", ");
  return [
    ...head,
    `${patient.approach === "bayesian" ? "Bayesian" : "A priori"}; ${(result.seconds ?? 0).toFixed(1)} s. Covariates: ${covariates}. Parameters: ${parameters}.`,
    "",
    ...(patient.warnings.length === 0
      ? []
      : ["Warnings:", "", ...patient.warnings.map((w) => `- ${w}`), ""]),
    "| Check | Paper | pk-harness | Difference | Tolerance | Within | Where |",
    "|---|---|---|---|---|---|---|",
    ...result.comparisons.map((c) => {
      const cells = [
        c.check,
        c.expected,
        c.actual ?? "none",
        c.difference === null || c.measure === null ? "–" : difference(c.measure, c.difference),
        tolerance(c),
        withinWords(c),
        `${c.source}, ${c.location}`,
      ];
      return `| ${cells.map(cell).join(" | ")} |`;
    }),
    "",
    ...notes(result.comparisons),
  ];
}

/** Within, or not, and whether the case expected that. */
function withinWords(c: Comparison): string {
  if (c.explained === null) return c.within ? "yes" : "**no**";
  if (agrees(c)) return "no, explained";
  return c.within ? "**yes, though a difference is explained**" : "**no, and not as explained**";
}

function notes(comparisons: readonly Comparison[]): string[] {
  const lines = comparisons.flatMap((c) => {
    const text = [
      c.rule,
      c.note,
      c.explained === null
        ? null
        : `Explained difference: ${c.explained.reason} pk-harness should give ${c.explained.expected}${c.explained.holds ? ", and does." : ", and does not."}`,
    ]
      .filter((t) => t !== null)
      .join(" ");
    return text === "" ? [] : [`- ${c.check}: ${text}`];
  });
  return lines.length === 0 ? [] : [...lines, ""];
}

function tolerance(c: Comparison): string {
  if (c.tolerance === null || c.allowed === null || c.measure === null) return "–";
  return `${c.tolerance}: ${difference(c.measure, c.allowed, true)}`;
}

/** A table cell: pipes escaped. */
function cell(text: string): string {
  return text.replaceAll("|", "\\|");
}

/** Four significant digits. */
function number(x: number): string {
  return Number(x.toPrecision(4)).toString();
}

/** A difference in its tolerance's measure; a tolerance itself (`limit`) without trailing zeros. */
function difference(measure: Measure, x: number, limit = false): string {
  switch (measure) {
    case "relative":
      return `${limit ? number(100 * x) : (100 * x).toFixed(1)}%`;
    case "absolute":
      return limit ? number(x) : x.toFixed(2);
  }
}
