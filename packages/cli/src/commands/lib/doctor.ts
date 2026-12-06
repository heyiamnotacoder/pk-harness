import { parseArgs } from "node:util";
import {
  applyFix,
  checkSetup,
  type CheckStatus,
  type OperatingSystem,
  type SetupCheck,
  type SetupReport,
} from "@pkh/core";
import type { CliIo } from "./io.ts";
import { table } from "./format.ts";

const OS_NAMES: Record<OperatingSystem, string> = {
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
};

const STATUS: Record<CheckStatus, string> = {
  found: "found",
  missing: "missing",
  "wrong-version": "wrong version",
};

/**
 * `pkh doctor [--yes]`: report the R setup, then offer the fixes core plans.
 * Nothing runs unless the user agrees at the prompt or passed --yes.
 */
export async function doctor(args: readonly string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: { yes: { type: "boolean", short: "y" } },
    strict: true,
  });
  const report = await checkSetup();
  io.stdout(formatReport(report));
  if (report.fixes.length === 0) return report.ready ? 0 : 1;

  io.stdout(formatFixes(report));
  const agreed =
    values.yes === true ||
    (io.confirm !== undefined &&
      (await io.confirm(`Run ${report.fixes.length === 1 ? "it" : "them"} now? [y/N] `)));
  if (!agreed) {
    io.stdout("\nNothing was changed. Run `pkh doctor --yes` to apply the fixes above.\n");
    return 1;
  }

  for (const fix of report.fixes) {
    io.stdout(`\n${fix.title}...\n`);
    if (!(await applyFix(fix))) {
      io.stderr(`\nThis did not finish cleanly: ${fix.display}\n`);
      break;
    }
  }
  io.stdout("\nChecking again.\n\n");
  const after = await checkSetup();
  io.stdout(formatReport(after));
  return after.ready ? 0 : 1;
}

function formatReport(report: SetupReport): string {
  const row = (check: SetupCheck) => [check.name, STATUS[check.status], detail(check)];
  const required = report.checks.filter((c) => c.required);
  const optional = report.checks.filter((c) => !c.required);
  const sections = [
    `pk-harness setup on ${OS_NAMES[report.os]}\n\n${table(["Required", "Status", ""], required.map(row))}`,
  ];
  if (optional.length > 0) {
    sections.push(table(["Optional", "Status", ""], optional.map(row)));
  }
  if (report.advice.length > 0) {
    const advice = report.advice.map(
      (a) =>
        `${indent(a.problem, "  ")}\n${a.steps.map((step, i) => `    ${String(i + 1)}. ${step}`).join("\n")}`,
    );
    sections.push(`What to do\n${advice.join("\n\n")}`);
  }
  sections.push(
    report.ready
      ? `Everything pk-harness needs is installed. Package versions are pinned in ${report.lockfile}.`
      : "Some of what pk-harness needs is missing.",
  );
  return `${sections.join("\n\n")}\n`;
}

function detail(check: SetupCheck): string {
  if (!check.required) {
    const found =
      check.expected === undefined || check.status === "found"
        ? check.found
        : `${check.found ?? "missing"}, pinned ${check.expected}`;
    return [found, `for ${check.neededFor ?? "some work"}`]
      .filter((part) => part !== undefined)
      .join(", ");
  }
  if (check.expected === undefined || check.status === "found") {
    return check.found ?? "";
  }
  return check.found === undefined
    ? `needs ${check.expected}`
    : `${check.found}, needs ${check.expected}`;
}

function formatFixes(report: SetupReport): string {
  const fixes = report.fixes.map(
    (fix, i) => `  ${String(i + 1)}. ${fix.title}\n       ${fix.display}`,
  );
  return `\npkh doctor can do this for you:\n${fixes.join("\n")}\n`;
}

function indent(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}
