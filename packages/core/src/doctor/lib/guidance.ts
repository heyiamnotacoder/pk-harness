// What to tell the user, and what pkh doctor may offer to run, for each
// problem on each operating system. Commands follow rig's install guide
// (https://rig.r-lib.org/install.html, read 2026-12-04).
import type { FixStep, OperatingSystem, SetupAdvice, SetupFix } from "./setup.ts";

const RIG_INSTALL: Record<OperatingSystem, string> = {
  macos:
    "Install rig, the R installation manager: `curl -LsSf https://r-lib.github.io/rig/install.sh | sh` (or `brew install r-rig`).",
  windows: "Install rig, the R installation manager: `winget install posit.rig`.",
  linux:
    "Install rig, the R installation manager: `curl -LsSf https://r-lib.github.io/rig/install.sh | sh`.",
};

const RIG_ADD_RELEASE = "Install the current R release: `rig add release`.";
const NEW_TERMINAL = "Open a new terminal so it finds R, and run `pkh doctor` again.";

export function noR(os: OperatingSystem, rig: boolean, said: string | undefined): SetupAdvice {
  return {
    problem:
      said === undefined
        ? "R is not installed, or Rscript is not on your PATH. pk-harness runs every calculation in R."
        : `R is installed but could not run. It said:\n${said}`,
    steps: [...(rig ? [] : [RIG_INSTALL[os]]), RIG_ADD_RELEASE, NEW_TERMINAL],
  };
}

export function oldR(
  os: OperatingSystem,
  rig: boolean,
  found: string,
  minimum: string,
): SetupAdvice {
  return {
    problem: `R ${found} is older than R ${minimum}, the oldest pk-harness supports.`,
    steps: [
      ...(rig ? [] : [RIG_INSTALL[os]]),
      RIG_ADD_RELEASE,
      "Make it the default: `rig default release`.",
      NEW_TERMINAL,
    ],
  };
}

export function rigFixes(rig: boolean): SetupFix[] {
  return rig ? [command("Install the current R release with rig", "rig", ["add", "release"])] : [];
}

const COMPILER_STEPS: Record<OperatingSystem, readonly string[]> = {
  macos: ["Install Apple's command line tools: `xcode-select --install`."],
  windows: [
    "Install Rtools for your R version: `rig rtools add`, or download it from https://cran.r-project.org/bin/windows/Rtools/.",
  ],
  linux: [
    "On Debian or Ubuntu: `sudo apt-get install build-essential`.",
    "On Fedora, RHEL or Rocky Linux: `sudo dnf install gcc gcc-c++ make`.",
  ],
};

export function noCompiler(os: OperatingSystem, detail: string): SetupAdvice {
  return {
    problem: `R could not compile a small C and C++ library. R needs a compiler to build packages from source, and later milestones compile each Model to C.\nThe compiler said:\n${detail}`,
    steps: [...COMPILER_STEPS[os], "Then run `pkh doctor` again."],
  };
}

export function compilerFixes(os: OperatingSystem, rig: boolean): SetupFix[] {
  if (os === "macos") {
    return [command("Install Apple's command line tools", "xcode-select", ["--install"])];
  }
  if (os === "windows" && rig) {
    return [command("Install Rtools with rig", "rig", ["rtools", "add"])];
  }
  return []; // Linux needs the distribution's package manager and sudo: steps only.
}

export function packagesNeeded(
  os: OperatingSystem,
  problems: readonly string[],
  lockfile: string,
): SetupAdvice {
  return {
    problem: problems.join("\n"),
    steps: [
      `Let \`pkh doctor\` install the versions pinned in ${lockfile}, or in R run \`renv::restore(lockfile = "${rPath(lockfile)}")\`.`,
      ...(os === "linux"
        ? [
            "On Linux, R builds packages from source: this needs the compiler and can take several minutes.",
          ]
        : []),
    ],
  };
}

export function pkharnessNeeded(problem: string, rPackageDir: string): SetupAdvice {
  return {
    problem,
    steps: [`Let \`pkh doctor\` install it, or run \`R CMD INSTALL "${rPackageDir}"\`.`],
  };
}

/**
 * Shared start of the fix scripts: install into the user's own library
 * (creating it if needed, as R does interactively) from CRAN unless the user
 * chose a repository.
 */
const PRELUDE = String.raw`
args <- commandArgs(trailingOnly = TRUE)
lib <- path.expand(strsplit(Sys.getenv("R_LIBS_USER"), .Platform$path.sep, fixed = TRUE)[[1]][1])
dir.create(lib, recursive = TRUE, showWarnings = FALSE)
.libPaths(c(lib, .libPaths()))
cran <- getOption("repos")["CRAN"]
if (is.na(cran) || cran == "@CRAN@") options(repos = c(CRAN = "https://cloud.r-project.org"))
`;

const RESTORE = String.raw`${PRELUDE}
if (!requireNamespace("renv", quietly = TRUE)) install.packages("renv", lib = lib)
renv::restore(lockfile = args[[1]], library = lib, prompt = FALSE, clean = FALSE)
`;

const INSTALL_SOURCE = String.raw`${PRELUDE}
install.packages(args[[1]], repos = NULL, type = "source", lib = lib)
`;

export function restoreFix(lockfile: string, userLibrary: string): SetupFix {
  return {
    title: `Install the pinned R package versions into ${userLibrary}`,
    display: `renv::restore(lockfile = "${rPath(lockfile)}")`,
    step: { kind: "r-script", script: RESTORE, args: [lockfile] },
  };
}

export function installPkharnessFix(rPackageDir: string, userLibrary: string): SetupFix {
  return {
    title: `Install the pkharness R package into ${userLibrary}`,
    display: `R CMD INSTALL "${rPackageDir}"`,
    step: { kind: "r-script", script: INSTALL_SOURCE, args: [rPackageDir] },
  };
}

function command(title: string, program: string, args: readonly string[]): SetupFix {
  const step: FixStep = { kind: "command", program, args };
  return { title, display: [program, ...args].join(" "), step };
}

/** R string literals take forward slashes on every platform. */
function rPath(path: string): string {
  return path.replaceAll("\\", "/");
}
