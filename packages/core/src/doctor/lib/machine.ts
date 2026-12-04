import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FixStep, OperatingSystem } from "./setup.ts";

/** What `pkh doctor` learns about the user's machine. */
export interface MachineState {
  readonly os: OperatingSystem;
  /** Whether rig, the R installation manager, is on PATH. */
  readonly rigInstalled: boolean;
  readonly r: RState;
}

export type RState =
  | { readonly kind: "absent" }
  /** Rscript is there but could not run the probe. */
  | { readonly kind: "broken"; readonly message: string }
  | {
      readonly kind: "present";
      readonly version: string;
      /** pk-harness's own R library for this R version, where fixes install packages. */
      readonly library: string;
      /** Each package asked about, with its installed version, or undefined when not installed. */
      readonly packages: Readonly<Record<string, string | undefined>>;
      /** Whether R could compile a small C and C++ library; `detail` names the compilers or the error. */
      readonly compiler: { readonly works: boolean; readonly detail: string };
    };

/**
 * The doctor's view of the machine: the seam its tests replace. The real one
 * runs Rscript and rig; a fake returns a prepared state and records fixes.
 */
export interface Machine {
  inspect(packages: readonly string[]): Promise<MachineState>;
  /** Run a fix, with the user's terminal attached. Resolves true when it exits with status 0. */
  run(step: FixStep): Promise<boolean>;
}

export interface MachineOptions {
  /** The Rscript program. Default: "Rscript" on PATH. */
  readonly rscript?: string;
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * Asks R about its version, the user library, the given packages and the
 * compiler. Prints one tab-separated, URL-encoded record per line, because
 * jsonlite may be one of the missing packages.
 */
const PROBE = String.raw`
enc <- function(x) utils::URLencode(enc2utf8(as.character(x)), reserved = TRUE)
say <- function(...) cat(paste(vapply(c(...), enc, ""), collapse = "\t"), "\n", sep = "")
say("r", as.character(getRversion()))
root <- Sys.getenv("PKH_R_LIBRARY")
say("library", if (nzchar(root)) file.path(root, paste(R.version$major, sub("[.].*$", "", R.version$minor), sep = ".")) else "")
for (p in commandArgs(trailingOnly = TRUE)) {
  v <- suppressWarnings(utils::packageDescription(p, fields = "Version"))
  say("pkg", p, if (is.na(v)) "" else v)
}
compiler <- local({
  dir <- tempfile("pkh-doctor-")
  dir.create(dir)
  old <- setwd(dir)
  on.exit({ setwd(old); unlink(dir, recursive = TRUE) })
  writeLines("int pkh_c(void) { return 0; }", "pkhc.c")
  writeLines(c("#include <vector>", 'extern "C" int pkh_cxx(void) { std::vector<int> v(1); return v[0]; }'), "pkhcxx.cpp")
  # system2 quotes the program itself.
  r <- file.path(R.home("bin"), "R")
  run <- function(...) tryCatch(
    suppressWarnings(system2(r, c(...), stdout = TRUE, stderr = TRUE)),
    error = function(e) structure(conditionMessage(e), status = 127L)
  )
  out <- run("CMD", "SHLIB", "-o", "pkhdoctor", "pkhc.c", "pkhcxx.cpp")
  status <- attr(out, "status")
  if (is.null(status) || status == 0) {
    c("ok", paste(c(run("CMD", "config", "CC")[1], run("CMD", "config", "CXX")[1]), collapse = "; "))
  } else {
    c("failed", paste(utils::tail(out, 5), collapse = "\n"))
  }
})
say("compiler", compiler[1], compiler[2])
`;

/** The machine pk-harness is running on. */
export function createMachine(options: MachineOptions = {}): Machine {
  const rscript = options.rscript ?? "Rscript";
  const env = options.env ?? process.env;
  return {
    async inspect(packages) {
      const [rigInstalled, r] = await Promise.all([
        capture("rig", ["--version"], env).then((result) => result?.code === 0),
        probeR(rscript, packages, env),
      ]);
      return { os: operatingSystem(), rigInstalled, r };
    },
    run(step) {
      return step.kind === "command"
        ? attached(step.program, step.args, env)
        : withScript(step.script, (file) => attached(rscript, [file, ...step.args], env));
    },
  };
}

function operatingSystem(): OperatingSystem {
  if (process.platform === "darwin") return "macos";
  if (process.platform === "win32") return "windows";
  return "linux";
}

async function probeR(
  rscript: string,
  packages: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<RState> {
  const result = await withScript(PROBE, (file) =>
    capture(rscript, ["--no-echo", "--no-restore", file, ...packages], env),
  );
  if (result === undefined) return { kind: "absent" };
  if (result.timedOut) {
    return {
      kind: "broken",
      message: `R did not answer within ${String(PROBE_TIMEOUT_MS / 1000)} s.`,
    };
  }
  const records = result.stdout
    .split(/\r?\n/)
    .filter((line) => line !== "")
    .map((line) => line.split("\t").map(decodeURIComponent));
  const field = (key: string) => records.find((record) => record[0] === key);
  const version = field("r")?.[1];
  const compiler = field("compiler");
  if (result.code !== 0 || version === undefined || compiler === undefined) {
    const said = result.stderr.trim().split(/\r?\n/).slice(-5).join("\n");
    return { kind: "broken", message: said === "" ? `exit code ${String(result.code)}` : said };
  }
  const installed: Record<string, string | undefined> = {};
  for (const [key, name, found] of records) {
    if (key === "pkg" && name !== undefined) installed[name] = found === "" ? undefined : found;
  }
  return {
    kind: "present",
    version,
    library: field("library")?.[1] ?? "",
    packages: installed,
    compiler: { works: compiler[1] === "ok", detail: compiler[2] ?? "" },
  };
}

/** Writes an R script to a temporary file, so no shell quoting is involved on any platform. */
async function withScript<T>(script: string, use: (file: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "pkh-doctor-"));
  const file = join(dir, "script.R");
  try {
    await writeFile(file, script);
    return await use(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const PROBE_TIMEOUT_MS = 120_000;

interface Captured {
  readonly code: number;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs a program and collects its output; undefined when the program does not exist. */
function capture(
  program: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<Captured | undefined> {
  return new Promise((resolve) => {
    execFile(program, [...args], { env, timeout: PROBE_TIMEOUT_MS }, (error, stdout, stderr) => {
      if (error !== null && (error as NodeJS.ErrnoException).code === "ENOENT") {
        resolve(undefined);
        return;
      }
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
      resolve({ code, timedOut: error?.killed === true, stdout, stderr });
    });
  });
}

/** Runs a program on the user's terminal, so they see its progress and can answer its prompts. */
function attached(program: string, args: readonly string[], env: NodeJS.ProcessEnv) {
  return new Promise<boolean>((resolve) => {
    const child = spawn(program, [...args], { env, stdio: "inherit" });
    child.on("error", () => {
      resolve(false);
    });
    child.on("exit", (code) => {
      resolve(code === 0);
    });
  });
}
