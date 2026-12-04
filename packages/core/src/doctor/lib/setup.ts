/** The operating systems pk-harness supports; guidance differs between them. */
export type OperatingSystem = "macos" | "windows" | "linux";

/** What `pkh doctor` found for one requirement. */
export type CheckStatus = "found" | "missing" | "wrong-version";

/** One line of the setup report: R, the compiler, or an R package. */
export interface SetupCheck {
  readonly name: string;
  readonly status: CheckStatus;
  /** The version found, or what was found instead (such as the compiler in use). */
  readonly found?: string;
  /** The version pk-harness needs: a pinned version, or a minimum such as ">= 4.1.0". */
  readonly expected?: string;
  /**
   * False for packages only later milestones need: they are reported for
   * information and never make the setup incomplete.
   */
  readonly required: boolean;
  /** For an informational check, when it becomes required, such as "milestone 3". */
  readonly neededFrom?: string;
}

/** A plain-words explanation of one problem, with steps for the user's operating system. */
export interface SetupAdvice {
  readonly problem: string;
  readonly steps: readonly string[];
}

/** What a fix runs: a program, or an R script run with the user's Rscript. */
export type FixStep =
  | { readonly kind: "command"; readonly program: string; readonly args: readonly string[] }
  | { readonly kind: "r-script"; readonly script: string; readonly args: readonly string[] };

/** Something `pkh doctor` can do for the user, once they confirm it. */
export interface SetupFix {
  readonly title: string;
  /** The command as the user would type it, shown before asking. */
  readonly display: string;
  readonly step: FixStep;
}

export interface SetupReport {
  readonly os: OperatingSystem;
  readonly checks: readonly SetupCheck[];
  /** True when every required check is found at the right version. */
  readonly ready: boolean;
  readonly advice: readonly SetupAdvice[];
  /** Fixes in the order they should run. Empty on a complete setup. */
  readonly fixes: readonly SetupFix[];
  /** The renv lockfile that pins the R package versions. */
  readonly lockfile: string;
}
