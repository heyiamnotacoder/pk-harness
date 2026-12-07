// summary.md: the newest results file as tables, one per case, each reference
// value beside pk-harness's with the difference, the tolerance and whether it
// is within; then the sources and every tolerance with its reason.
import type { Measure } from "./compare.ts";
import { caseWithin, type CaseResult, type PopPkResults } from "./results.ts";

export function popPkMarkdown(results: PopPkResults): string {
  const { os, machine, node } = results.environment;
  const { versions } = results;
  const software = [
    `pk-harness ${versions.pkh}${versions.commit === null ? "" : ` (${versions.commit})`}`,
    `fit-model ${versions.fitModel}`,
    ...(versions.r === null
      ? []
      : [
          `R ${versions.r.version}`,
          ...Object.entries(versions.r.packages).map(([name, version]) => `${name} ${version}`),
        ]),
    `Node ${node}`,
  ];
  const outside = results.results.filter((r) => !caseWithin(r));
  return [
    "# Population PK validation (validation arm 2)",
    "",
    "Written by `pnpm benchmark:poppk` from the newest results file in this folder; do not edit by hand. Each case imports a public or simulated Dataset and fits it with the fit-model Tool through core's Tool runner, then compares the estimates with reference values, each citing its source and judged by a named tolerance (listed with its reason at the end). The cases are `../cases.json`; `../README.md` says how they were chosen.",
    "",
    `## ${results.startedAt.slice(0, 16).replace("T", " ")} UTC: ${os.platform} ${os.release} ${machine.arch}`,
    "",
    `Cases version ${results.cases.version}. ${machine.cpu}, ${String(machine.cpus)} CPUs, ${String(machine.memoryGiB)} GiB. ${software.join(", ")}.`,
    "",
    outside.length === 0
      ? "Every value is within its tolerance."
      : `Outside a tolerance or failed: ${outside.map((r) => r.id).join(", ")}.`,
    "",
    ...results.results.flatMap(caseSection),
    "## Sources",
    "",
    ...Object.entries(results.cases.sources).map(
      ([name, s]) => `- **${name}**: ${s.citation} ${s.where}`,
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

function caseSection(result: CaseResult): string[] {
  const head = [`### ${result.id}`, "", `${result.description} Dataset \`${result.dataset}\`.`, ""];
  if (result.status === "failed" || result.fit === null) {
    return [...head, `**Failed**: ${result.error ?? "no reason recorded"}`, ""];
  }
  const { fit } = result;
  const how = `${fit.method === "saem" ? `SAEM, seed ${String(fit.seed)}` : "FOCEi"}; ${String(fit.subjects)} subjects, ${String(fit.observations)} observations; ${(result.seconds ?? 0).toFixed(1)} s; covariance step ${fit.covarianceStep}.`;
  return [
    ...head,
    how,
    "",
    "| Quantity | Reference | Source | pk-harness | Difference | Tolerance | Within |",
    "|---|---|---|---|---|---|---|",
    ...result.comparisons.map((c) => {
      const reference =
        c.referenceSe === null
          ? number(c.reference)
          : `${number(c.reference)} (SE ${number(c.referenceSe)})`;
      const cells = [
        c.quantity,
        reference,
        c.source,
        c.actual === null ? `none: ${c.note ?? ""}` : number(c.actual),
        c.difference === null ? "–" : difference(c.measure, c.difference),
        `${c.tolerance}: ${difference(c.measure, c.allowed, true)}`,
        c.within ? "yes" : "**no**",
      ];
      return `| ${cells.join(" | ")} |`;
    }),
    "",
  ];
}

/** Four significant digits, as the references are mostly published. */
function number(x: number): string {
  return Number(x.toPrecision(4)).toString();
}

/** A difference in its tolerance's measure; a tolerance itself (`limit`) without trailing zeros. */
function difference(measure: Measure, x: number, limit = false): string {
  const fixed = (digits: number) => (limit ? number(x) : x.toFixed(digits));
  switch (measure) {
    case "relative":
      return `${limit ? number(100 * x) : (100 * x).toFixed(x < 0.1 ? 2 : 1)}%`;
    case "absolute":
      return number(x);
    case "reference standard errors":
      return `${fixed(2)} published SE`;
    case "estimate standard errors":
      return `${fixed(2)} SE of the estimate`;
  }
}
