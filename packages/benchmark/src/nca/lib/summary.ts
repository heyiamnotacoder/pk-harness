// summary.md: the newest results file as one table per case, a row per
// parameter with how many subjects matched and the largest relative
// difference, then the sources and the tolerance with its reason.
import { describeSetup, runHeading } from "../../machine/index.ts";
import type { NcaComparison } from "./compare.ts";
import { byParameter, ncaCaseWithin, type NcaCaseResult, type NcaResults } from "./results.ts";

export function ncaMarkdown(results: NcaResults): string {
  const outside = results.results.filter((r) => !ncaCaseWithin(r));
  const { tolerance } = results.cases;
  return [
    "# NCA validation (validation arm 1)",
    "",
    "Written by `pnpm benchmark:nca` from the newest results file in this folder; do not edit by hand. Each case imports a public or simulated Dataset and runs the nca Tool through core's Tool runner as the reference program analysed it, then compares every subject's results with the reference's: Cmax, Tmax and the points λz was fitted on must be equal, every computed parameter within the relative tolerance. CL and Vz are rescaled to the dose the reference used. A subject the Tool reports that the reference does not list fails as Subject. In each case's NCA summary, “flagged” counts subjects whose λz fit misses one of PKNCA's fit criteria (adjusted R², the fit's span in half-lives, the share of AUCinf extrapolated); flags are reported with the results, not compared. The cases are `../cases.json`; `../README.md` says how they were chosen.",
    "",
    `## ${runHeading(results.startedAt, results.environment)}`,
    "",
    `Cases version ${results.cases.version}. ${describeSetup(results.environment, results.versions, [`nca ${results.versions.nca}`])}`,
    "",
    outside.length === 0
      ? `Every value of every subject is equal to the reference's or within ${relativeText(tolerance.relative)} of it.`
      : `Outside the tolerance or failed: ${outside.map((r) => r.id).join(", ")}.`,
    "",
    ...parameterTable(
      "### Every case",
      results.results.flatMap((r) => r.comparisons),
    ),
    ...results.results.flatMap(caseSection),
    "## Sources",
    "",
    ...Object.entries(results.cases.sources).map(
      ([name, s]) => `- **${name}**: ${s.citation} ${s.where}`,
    ),
    "",
    "## Tolerance",
    "",
    `Relative ${relativeText(tolerance.relative)}: ${tolerance.reason}`,
    "",
  ].join("\n");
}

function caseSection(result: NcaCaseResult): string[] {
  if (result.status === "failed") {
    return [
      `### ${result.id}`,
      "",
      `${result.description} Dataset \`${result.dataset}\`; reference \`${result.reference}\` (${result.source}).`,
      "",
      `**Failed**: ${result.error ?? "no reason recorded"}`,
      "",
    ];
  }
  const subjects = new Set(result.comparisons.map((c) => c.subject)).size;
  return parameterTable(
    `### ${result.id}`,
    result.comparisons,
    `${result.description} Dataset \`${result.dataset}\`; reference \`${result.reference}\` (${result.source}).\n\n${result.summary ?? ""}; ${String(subjects)} subjects compared; ${(result.seconds ?? 0).toFixed(1)} s.`,
  );
}

/** Per parameter: how many subjects were within, and the largest relative difference. */
function parameterTable(
  heading: string,
  comparisons: readonly NcaComparison[],
  text?: string,
): string[] {
  return [
    heading,
    "",
    ...(text === undefined ? [] : [text, ""]),
    "| Parameter | Compared | Subjects within | Largest relative difference |",
    "|---|---|---|---|",
    ...byParameter(comparisons).map((p) => {
      const within = p.within === p.compared ? String(p.within) : `**${String(p.within)}**`;
      return `| ${p.parameter} | ${p.exact ? "equal" : "relative"} | ${within}/${String(p.compared)} | ${p.largest === null ? "–" : scientific(p.largest)} |`;
    }),
    "",
  ];
}

/** A relative difference such as 3.2e-9, or 0. */
export function scientific(x: number): string {
  return x === 0 ? "0" : x.toExponential(1);
}

/** A tolerance such as 1e−6. */
export function relativeText(x: number): string {
  return x
    .toExponential()
    .replace(/\.?0+e/, "e")
    .replace("e-", "e−");
}
