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
const RIG_DEFAULT = "Make it the R your terminal starts: `rig default release`.";
const NEW_TERMINAL = "Open a new terminal so it finds that R, and run `pkh doctor` again.";

const installRig = (os: OperatingSystem, rigInstalled: boolean) =>
  rigInstalled ? [] : [RIG_INSTALL[os]];

export function noR(
  os: OperatingSystem,
  rigInstalled: boolean,
  error: string | undefined,
): SetupAdvice {
  return {
    problem:
      error === undefined
        ? "R is not installed, or Rscript is not on your PATH. pk-harness runs every calculation in R."
        : `R is installed but could not run. It said:\n${error}`,
    steps: [...installRig(os, rigInstalled), RIG_ADD_RELEASE, NEW_TERMINAL],
  };
}

export function oldR(
  os: OperatingSystem,
  rigInstalled: boolean,
  found: string,
  minimum: string,
): SetupAdvice {
  return {
    problem: `R ${found} is older than R ${minimum}, the oldest pk-harness supports. The compiler and packages are checked once R is new enough.`,
    steps: [...installRig(os, rigInstalled), RIG_ADD_RELEASE, RIG_DEFAULT, NEW_TERMINAL],
  };
}

export function installRFixes(rigInstalled: boolean): SetupFix[] {
  return rigInstalled
    ? [command("Install the current R release with rig", "rig", ["add", "release"])]
    : [];
}

export function updateRFixes(rigInstalled: boolean): SetupFix[] {
  return rigInstalled
    ? [
        ...installRFixes(rigInstalled),
        command("Make it the R your terminal starts", "rig", ["default", "release"]),
      ]
    : [];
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

export function compilerFixes(os: OperatingSystem, rigInstalled: boolean): SetupFix[] {
  if (os === "macos") {
    // Opens Apple's installer and returns at once: the user finishes it, then re-runs doctor.
    return [
      command("Start the installer for Apple's command line tools", "xcode-select", ["--install"]),
    ];
  }
  if (os === "windows" && rigInstalled) {
    return [command("Install Rtools with rig", "rig", ["rtools", "add"])];
  }
  return []; // Linux needs the distribution's package manager and sudo: steps only.
}

export function packagesNeeded(
  problems: readonly string[],
  lockfile: string,
  library: string,
): SetupAdvice {
  return {
    problem: problems.join("\n"),
    steps: [
      `Let \`pkh doctor\` install the versions pinned in ${lockfile}. They go into pk-harness's own R library, ${library}, so the packages your other R work uses are not changed.`,
      "Versions with no ready-made binary for your R are built from source: this needs the compiler and can take several minutes.",
      `To do it yourself, in R: \`renv::restore(lockfile = "${rPath(lockfile)}", library = "${rPath(library)}")\`.`,
    ],
  };
}

export function pkharnessNeeded(
  problem: string,
  rPackageDir: string,
  library: string,
): SetupAdvice {
  return {
    problem,
    steps: [
      `Let \`pkh doctor\` install it, or run \`R CMD INSTALL -l "${library}" "${rPackageDir}"\`.`,
    ],
  };
}

/**
 * Shared start of the fix scripts: install into pk-harness's own library for
 * this R version (the folder R_LIBS_USER's "%v" entry names; see rbridge),
 * from CRAN unless the user chose a repository.
 */
const PRELUDE = String.raw`
args <- commandArgs(trailingOnly = TRUE)
root <- Sys.getenv("PKH_R_LIBRARY")
if (!nzchar(root)) stop("PKH_R_LIBRARY is not set.")
lib <- file.path(root, paste(R.version$major, sub("[.].*$", "", R.version$minor), sep = "."))
dir.create(lib, recursive = TRUE, showWarnings = FALSE)
.libPaths(c(lib, .libPaths()))
cran <- getOption("repos")["CRAN"]
if (is.na(cran) || cran == "@CRAN@") options(repos = c(CRAN = "https://cloud.r-project.org"))
`;

const RESTORE = String.raw`${PRELUDE}
if (!requireNamespace("renv", quietly = TRUE)) install.packages("renv", lib = lib)
# Further arguments name the packages to restore; none restores the whole lockfile.
packages <- if (length(args) > 1L) args[-1L] else NULL
renv::restore(lockfile = args[[1]], library = lib, packages = packages, prompt = FALSE, clean = FALSE)
`;

const INSTALL_SOURCE = String.raw`${PRELUDE}
install.packages(args[[1]], repos = NULL, type = "source", lib = lib)
`;

/** Install the pinned versions of these packages; `purpose` names what they are for, when not everything. */
export function restoreFix(
  lockfile: string,
  library: string,
  packages: readonly string[],
  purpose?: string,
): SetupFix {
  const listed = `c(${packages.map((name) => `"${name}"`).join(", ")})`;
  return {
    title: `Install the pinned R package versions${purpose === undefined ? "" : ` for ${purpose}`} into ${library}`,
    display: `renv::restore(lockfile = "${rPath(lockfile)}", library = "${rPath(library)}", packages = ${listed})`,
    step: { kind: "r-script", script: RESTORE, args: [lockfile, ...packages] },
  };
}

export function fittingPackagesNeeded(
  fitting: readonly string[],
  problems: readonly string[],
  lockfile: string,
  library: string,
): SetupAdvice {
  return {
    problem: [
      `Model fitting needs ${fitting.join(" and ")}, at the versions pk-harness pins; NCA works without them.`,
      ...problems,
    ].join("\n"),
    steps: [
      `Let \`pkh doctor\` install them into pk-harness's own R library, ${library}, from ${lockfile}.`,
      "rxode2 compiles each Model with the C/C++ compiler, and versions with no ready-made binary for your R are built from source, which can take twenty minutes or more.",
    ],
  };
}

export function installPkharnessFix(rPackageDir: string, library: string): SetupFix {
  return {
    title: `Install the pkharness R package into ${library}`,
    display: `R CMD INSTALL -l "${library}" "${rPackageDir}"`,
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
