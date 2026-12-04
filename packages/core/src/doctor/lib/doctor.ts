import * as guidance from "./guidance.ts";
import { createMachine, type Machine, type MachineState } from "./machine.ts";
import {
  compareVersions,
  DEFAULT_R_PACKAGE_DIR,
  readRequirements,
  type Requirements,
} from "./requirements.ts";
import type { SetupAdvice, SetupCheck, SetupFix, SetupReport } from "./setup.ts";

export interface DoctorOptions {
  /** The Rscript program and environment to check; the same R that Tool Runs will start. */
  readonly r?: { readonly command?: string; readonly env?: NodeJS.ProcessEnv };
  /** The pkharness R package's source folder, holding its DESCRIPTION and renv.lock. */
  readonly rPackageDir?: string;
  /** Replaces the real machine; for tests. */
  readonly machine?: Machine;
}

/** Packages that only later milestones need: reported, never required yet. */
const LATER_PACKAGES = [
  { name: "rxode2", neededFrom: "milestone 3" },
  { name: "nlmixr2", neededFrom: "milestone 3" },
] as const;

/** How many differing dependencies the advice names before "and N more". */
const SHOWN_DEPENDENCIES = 5;

/** renv installs the lockfile; it is not something pkharness depends on. */
const INSTALLER = "renv";

/**
 * Check the R setup pk-harness needs: R, a working compiler, the pinned R
 * packages and the pkharness engine. Changes nothing: fixes are returned for
 * the caller to offer, and run only through `applyFix`.
 */
export async function checkSetup(options: DoctorOptions = {}): Promise<SetupReport> {
  const requirements = await readRequirements(options.rPackageDir ?? DEFAULT_R_PACKAGE_DIR);
  const asked = [...requirements.pinned.keys(), "pkharness", ...LATER_PACKAGES.map((p) => p.name)];
  const machine = await machineFor(options).inspect(asked);
  return diagnose(machine, requirements);
}

/** Run one fix the user agreed to. Resolves true when it finished without error. */
export function applyFix(fix: SetupFix, options: DoctorOptions = {}): Promise<boolean> {
  return machineFor(options).run(fix.step);
}

function machineFor(options: DoctorOptions): Machine {
  if (options.machine !== undefined) return options.machine;
  return createMachine({
    ...(options.r?.command === undefined ? {} : { rscript: options.r.command }),
    ...(options.r?.env === undefined ? {} : { env: options.r.env }),
  });
}

function diagnose(machine: MachineState, requirements: Requirements): SetupReport {
  const { os, rig, r } = machine;
  const minimum = `>= ${requirements.minimumR}`;
  const report = (checks: SetupCheck[], advice: SetupAdvice[], fixes: SetupFix[]): SetupReport => ({
    os,
    checks,
    ready: checks.every((c) => !c.required || c.status === "found"),
    advice,
    fixes,
    lockfile: requirements.lockfile,
  });

  if (r.kind !== "present") {
    // Nothing else can be checked without R.
    return report(
      [{ name: "R", status: "missing", expected: minimum, required: true }],
      [guidance.noR(os, rig, r.kind === "broken" ? r.message : undefined)],
      guidance.rigFixes(rig),
    );
  }

  const checks: SetupCheck[] = [];
  const advice: SetupAdvice[] = [];
  const fixes: SetupFix[] = [];

  const rOld = compareVersions(r.version, requirements.minimumR) < 0;
  checks.push({
    name: "R",
    status: rOld ? "wrong-version" : "found",
    found: r.version,
    expected: minimum,
    required: true,
  });
  if (rOld) {
    advice.push(guidance.oldR(os, rig, r.version, requirements.minimumR));
    fixes.push(...guidance.rigFixes(rig));
  }

  checks.push({
    name: "C/C++ compiler",
    status: r.compiler.works ? "found" : "missing",
    ...found(r.compiler.works ? r.compiler.detail : undefined),
    required: true,
  });
  if (!r.compiler.works) {
    advice.push(guidance.noCompiler(os, r.compiler.detail));
    fixes.push(...guidance.compilerFixes(os, rig));
  }

  const installed = (name: string) => r.packages[name];
  const packageProblems: string[] = [];
  for (const name of requirements.direct) {
    const pinned = requirements.pinned.get(name) ?? "";
    const version = installed(name);
    const status =
      version === undefined ? "missing" : version === pinned ? "found" : "wrong-version";
    checks.push({ name, status, ...found(version), expected: pinned, required: true });
    if (version === undefined) packageProblems.push(`${name} is not installed.`);
    else if (version !== pinned) {
      packageProblems.push(`${name} ${version} is installed, but pk-harness pins ${pinned}.`);
    }
  }

  const dependencies = [...requirements.pinned].filter(
    ([name]) => name !== INSTALLER && !requirements.direct.includes(name),
  );
  const differing = dependencies.filter(([name, pinned]) => installed(name) !== pinned);
  if (differing.length === 0) {
    const count = dependencies.length;
    checks.push({
      name: "Dependencies",
      status: "found",
      found: `${String(count)} pinned package${count === 1 ? "" : "s"}`,
      required: true,
    });
  } else {
    checks.push({
      name: "Dependencies",
      status: differing.some(([name]) => installed(name) === undefined)
        ? "missing"
        : "wrong-version",
      found: `${String(differing.length)} of ${String(dependencies.length)} differ from the lockfile`,
      required: true,
    });
    const shown = differing
      .slice(0, SHOWN_DEPENDENCIES)
      .map(([name, pinned]) => `${name} ${installed(name) ?? "missing"} (pinned ${pinned})`);
    const more = differing.length - shown.length;
    packageProblems.push(
      `${String(differing.length)} of the ${String(dependencies.length)} packages that ${requirements.direct.join(" and ")} depend on are missing or at other versions than the lockfile pins: ${shown.join(", ")}${more > 0 ? `, and ${String(more)} more` : ""}.`,
    );
  }
  if (packageProblems.length > 0) {
    advice.push(guidance.packagesNeeded(os, packageProblems, requirements.lockfile));
    fixes.push(guidance.restoreFix(requirements.lockfile, r.userLibrary));
  }

  const engine = installed("pkharness");
  const engineStatus =
    engine === undefined
      ? "missing"
      : engine === requirements.pkharness
        ? "found"
        : "wrong-version";
  checks.push({
    name: "pkharness",
    status: engineStatus,
    ...found(engine),
    expected: requirements.pkharness,
    required: true,
  });
  if (engineStatus !== "found") {
    advice.push(
      guidance.pkharnessNeeded(
        engine === undefined
          ? "The pkharness R package, which runs pk-harness's calculations, is not installed."
          : `pkharness ${engine} is installed, but this pk-harness needs ${requirements.pkharness}.`,
        requirements.rPackageDir,
      ),
    );
    fixes.push(guidance.installPkharnessFix(requirements.rPackageDir, r.userLibrary));
  }

  for (const { name, neededFrom } of LATER_PACKAGES) {
    const version = installed(name);
    checks.push({
      name,
      status: version === undefined ? "missing" : "found",
      ...found(version),
      required: false,
      neededFrom,
    });
  }

  return report(checks, advice, fixes);
}

/** `found` is left out, not undefined, when nothing was found. */
function found(value: string | undefined): { readonly found?: string } {
  return value === undefined ? {} : { found: value };
}
