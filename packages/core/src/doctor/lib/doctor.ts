import { withPkhRLibrary } from "../../rbridge/index.ts";
import * as guidance from "./guidance.ts";
import { createMachine, type Machine, type MachineState } from "./machine.ts";
import {
  compareVersions,
  DEFAULT_R_PACKAGE_DIR,
  readRequirements,
  type Requirements,
} from "./requirements.ts";
import type { CheckStatus, SetupAdvice, SetupCheck, SetupFix, SetupReport } from "./setup.ts";

export interface DoctorOptions {
  /** The pkharness R package's source folder, holding its DESCRIPTION and renv.lock. */
  readonly rPackageDir?: string;
  /** Replaces the real machine; for tests. */
  readonly machine?: Machine;
}

/** What the optional packages are for: reported, never required. */
const FITTING = "Model fitting";

/** How many differing dependencies the advice names before "and N more". */
const SHOWN_DEPENDENCIES = 5;

/**
 * Check the R setup pk-harness needs: R, a working compiler, the pinned R
 * packages and the pkharness engine. Changes nothing: fixes are returned for
 * the caller to offer, and run only through `applyFix`.
 */
export async function checkSetup(options: DoctorOptions = {}): Promise<SetupReport> {
  const requirements = await readRequirements(options.rPackageDir ?? DEFAULT_R_PACKAGE_DIR);
  const asked = [...requirements.pinned.keys(), "pkharness"];
  const machine = await machineFor(options).inspect(asked);
  return diagnose(machine, requirements);
}

/** Run one fix the user agreed to. Resolves true when it finished without error. */
export function applyFix(fix: SetupFix, options: DoctorOptions = {}): Promise<boolean> {
  return machineFor(options).run(fix.step);
}

function machineFor(options: DoctorOptions): Machine {
  // The same R environment Tool Runs use, so doctor checks what they will load.
  return options.machine ?? createMachine({ env: withPkhRLibrary(process.env) });
}

/** One part of the diagnosis: its report lines, what to tell the user, and what doctor may run. */
interface Finding {
  readonly checks: readonly SetupCheck[];
  readonly advice?: SetupAdvice;
  readonly fixes?: readonly SetupFix[];
}

/**
 * Fixes are staged: R first, then the compiler, then packages, because each
 * needs the one before. Later stages are reported but not offered until then.
 */
function diagnose(machine: MachineState, requirements: Requirements): SetupReport {
  const r = checkR(machine, requirements);
  if (machine.r.kind !== "present" || r.checks.some((c) => c.status !== "found")) {
    return report(machine, requirements, [r]);
  }
  const compilerWorks = machine.r.compiler.works;
  return report(machine, requirements, [
    r,
    checkCompiler(machine),
    checkPackages(machine, requirements, compilerWorks),
    checkEngine(machine, requirements, compilerWorks),
    checkFitting(machine, requirements, compilerWorks),
  ]);
}

function report(
  machine: MachineState,
  requirements: Requirements,
  findings: readonly Finding[],
): SetupReport {
  const checks = findings.flatMap((f) => f.checks);
  return {
    os: machine.os,
    checks,
    ready: checks.every((c) => !c.required || c.status === "found"),
    advice: findings.flatMap((f) => (f.advice === undefined ? [] : [f.advice])),
    fixes: findings.flatMap((f) => f.fixes ?? []),
    lockfile: requirements.lockfile,
  };
}

function checkR({ os, rigInstalled, r }: MachineState, requirements: Requirements): Finding {
  const expected = `>= ${requirements.minimumR}`;
  if (r.kind !== "present") {
    return {
      checks: [{ name: "R", status: "missing", expected, required: true }],
      advice: guidance.noR(os, rigInstalled, r.kind === "broken" ? r.message : undefined),
      fixes: guidance.installRFixes(rigInstalled),
    };
  }
  const old = compareVersions(r.version, requirements.minimumR) < 0;
  const check: SetupCheck = {
    name: "R",
    status: old ? "wrong-version" : "found",
    found: r.version,
    expected,
    required: true,
  };
  if (!old) return { checks: [check] };
  return {
    checks: [check],
    advice: guidance.oldR(os, rigInstalled, r.version, requirements.minimumR),
    fixes: guidance.updateRFixes(rigInstalled),
  };
}

function checkCompiler({ os, rigInstalled, r }: MachineState): Finding {
  if (r.kind !== "present") return { checks: [] };
  const { works, detail } = r.compiler;
  const check: SetupCheck = {
    name: "C/C++ compiler",
    status: works ? "found" : "missing",
    ...foundField(works ? detail : undefined),
    required: true,
  };
  if (works) return { checks: [check] };
  return {
    checks: [check],
    advice: guidance.noCompiler(os, detail),
    fixes: guidance.compilerFixes(os, rigInstalled),
  };
}

/** The packages pkharness imports, one line each, and their dependencies as one line. */
function checkPackages(
  { r }: MachineState,
  requirements: Requirements,
  compilerWorks: boolean,
): Finding {
  if (r.kind !== "present") return { checks: [] };
  const installed = (name: string) => r.packages[name];
  const checks: SetupCheck[] = [];
  const problems: string[] = [];

  for (const name of requirements.direct) {
    const check = versionCheck(name, installed(name), requirements.pinned.get(name) ?? "");
    checks.push(check);
    if (check.status !== "found") problems.push(versionProblem(check, "pk-harness pins"));
  }

  const dependencies = dependencyCheck(
    "Dependencies",
    requirements.direct,
    requirements.directDependencies,
    requirements,
    installed,
    { required: true },
  );
  checks.push(dependencies.check);
  if (dependencies.problem !== undefined) problems.push(dependencies.problem);

  if (problems.length === 0) return { checks };
  const packages = [...requirements.direct, ...requirements.directDependencies];
  return {
    checks,
    advice: guidance.packagesNeeded(problems, requirements.lockfile, r.library),
    // Pinned versions may have to be built from source: wait for a working compiler.
    fixes: compilerWorks ? [guidance.restoreFix(requirements.lockfile, r.library, packages)] : [],
  };
}

/**
 * The packages Model fitting loads, and theirs: reported, never required, so
 * NCA works without them; installed on their own, since they take long to
 * build.
 */
function checkFitting(
  { r }: MachineState,
  requirements: Requirements,
  compilerWorks: boolean,
): Finding {
  if (r.kind !== "present" || requirements.fitting.length === 0) return { checks: [] };
  const optional = { required: false, neededFor: FITTING } as const;
  const installed = (name: string) => r.packages[name];
  const checks: SetupCheck[] = requirements.fitting.map((name) => ({
    ...versionCheck(name, installed(name), requirements.pinned.get(name) ?? ""),
    ...optional,
  }));
  const dependencies = dependencyCheck(
    "Fitting dependencies",
    requirements.fitting,
    requirements.fittingDependencies,
    requirements,
    installed,
    optional,
  );
  checks.push(dependencies.check);
  const problems = [
    ...checks
      .slice(0, requirements.fitting.length)
      .filter((check) => check.status !== "found")
      .map((check) => versionProblem(check, "pk-harness pins")),
    ...(dependencies.problem === undefined ? [] : [dependencies.problem]),
  ];
  if (problems.length === 0) return { checks };
  const packages = [...requirements.fitting, ...requirements.fittingDependencies];
  return {
    checks,
    advice: guidance.fittingPackagesNeeded(
      requirements.fitting,
      problems,
      requirements.lockfile,
      r.library,
    ),
    fixes: compilerWorks
      ? [guidance.restoreFix(requirements.lockfile, r.library, packages, FITTING)]
      : [],
  };
}

/** One line for a group of pinned dependencies, and what is wrong with them, if anything. */
function dependencyCheck(
  name: string,
  dependents: readonly string[],
  dependencies: readonly string[],
  requirements: Requirements,
  installed: (name: string) => string | undefined,
  kind: Pick<SetupCheck, "required" | "neededFor">,
): { check: SetupCheck; problem?: string } {
  const differing = dependencies.filter((d) => installed(d) !== requirements.pinned.get(d));
  const n = dependencies.length;
  if (differing.length === 0) {
    return {
      check: {
        name,
        status: "found",
        found: `${String(n)} pinned package${n === 1 ? "" : "s"}`,
        ...kind,
      },
    };
  }
  const shown = differing
    .slice(0, SHOWN_DEPENDENCIES)
    .map((d) => `${d} ${installed(d) ?? "missing"} (pinned ${requirements.pinned.get(d) ?? ""})`);
  const more = differing.length - shown.length;
  return {
    check: {
      name,
      status: differing.some((d) => installed(d) === undefined) ? "missing" : "wrong-version",
      found: `${String(differing.length)} of ${String(n)} differ from the lockfile`,
      ...kind,
    },
    problem: `${String(differing.length)} of the ${String(n)} packages that ${dependents.join(" and ")} depend on are missing or at other versions than the lockfile pins: ${shown.join(", ")}${more > 0 ? `, and ${String(more)} more` : ""}.`,
  };
}

function checkEngine(
  { r }: MachineState,
  requirements: Requirements,
  compilerWorks: boolean,
): Finding {
  if (r.kind !== "present") return { checks: [] };
  const check = versionCheck("pkharness", r.packages.pkharness, requirements.pkharness);
  if (check.status === "found") return { checks: [check] };
  return {
    checks: [check],
    advice: guidance.pkharnessNeeded(
      check.status === "missing"
        ? "The pkharness R package, which runs pk-harness's calculations, is not installed."
        : versionProblem(check, "this pk-harness needs"),
      requirements.rPackageDir,
      r.library,
    ),
    fixes: compilerWorks ? [guidance.installPkharnessFix(requirements.rPackageDir, r.library)] : [],
  };
}

function versionCheck(name: string, found: string | undefined, expected: string): SetupCheck {
  const status: CheckStatus =
    found === undefined ? "missing" : found === expected ? "found" : "wrong-version";
  return { name, status, ...foundField(found), expected, required: true };
}

function versionProblem(check: SetupCheck, needs: string): string {
  return check.found === undefined
    ? `${check.name} is not installed.`
    : `${check.name} ${check.found} is installed, but ${needs} ${check.expected ?? ""}.`;
}

/** `found` is left out, not undefined, when nothing was found. */
function foundField(value: string | undefined): { readonly found?: string } {
  return value === undefined ? {} : { found: value };
}
