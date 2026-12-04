import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  createRunner,
  initProject,
  openProject,
  pkhVersion,
  ProjectError,
  RBridgeError,
  RequirementsError,
  ToolInputError,
  type RunRecord,
} from "@pkh/core";
import { doctor } from "./doctor.ts";
import type { CliIo } from "./io.ts";
import { formatRun } from "./format.ts";
import { parseImportOptions } from "./import-options.ts";
import { parseNcaOptions } from "./nca-options.ts";
import { UsageError } from "./usage.ts";

const USAGE = `Usage: pkh <command> [options]

Commands:
  init [folder]          Create a Project (a git repository) in folder, or here.
  import <file>          Import a NONMEM-style CSV or TSV file as the Project's Dataset.
      --origin <origin>    Where the records came from: public or simulated.
                           (patient-derived is refused until de-identification lands.)
      --unit <COL=unit>    Unit of a value column; repeat for TIME, DV, AMT and every covariate.
      --map <STD=column>   Take standard column STD (ID, TIME, DV, AMT, EVID, MDV, CMT)
                           from the file's column; repeat as needed.
  nca                    Single-dose NCA per subject with PKNCA: Cmax, Tmax, AUClast, AUCinf,
                         AUC%extrapolated, half-life, λz, CL and Vz, then summary statistics.
      --route <route>      extravascular (default; CL/F and Vz/F) or iv-bolus.
      --auc-method <m>     linear-up-log-down (default) or linear.
      --lambda-z <ID=t,..> Fit λz for subject ID on the observations at these times after
                           the dose (at least 3);
                           repeat per subject. Other subjects use PKNCA's automatic rule.
  doctor                 Check R, the compiler and the pinned R packages, and offer to fix them.
      -y, --yes            Apply the offered fixes without asking.

Options:
  -h, --help             Show this help.
  -v, --version          Show the pk-harness version.
`;

/** Run one `pkh` command. Returns the process exit code. */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case undefined:
      case "-h":
      case "--help":
      case "help":
        io.stdout(USAGE);
        return command === undefined ? 1 : 0;
      case "-v":
      case "--version":
        io.stdout(`${pkhVersion}\n`);
        return 0;
      case "init":
        return await init(rest, io);
      case "import":
        return await runTool("import-dataset", parseImportOptions(rest, io.cwd), io);
      case "doctor":
        return await doctor(rest, io);
      case "nca":
        return await runTool("nca", parseNcaOptions(rest), io);
      default:
        io.stderr(`Unknown command "${command}".\n\n${USAGE}`);
        return 1;
    }
  } catch (error) {
    if (
      error instanceof UsageError ||
      error instanceof ToolInputError ||
      error instanceof ProjectError ||
      error instanceof RBridgeError ||
      error instanceof RequirementsError ||
      (error instanceof TypeError &&
        "code" in error &&
        String(error.code).startsWith("ERR_PARSE_ARGS"))
    ) {
      io.stderr(`${error.message}\n`);
      return 1;
    }
    throw error;
  }
}

async function init(args: readonly string[], io: CliIo): Promise<number> {
  const { positionals } = parseArgs({ args: [...args], options: {}, allowPositionals: true });
  if (positionals.length > 1) throw new UsageError("pkh init takes at most one folder.");
  const project = await initProject(resolve(io.cwd, positionals[0] ?? "."));
  io.stdout(`Created a pk-harness Project in ${project.root}\n`);
  return 0;
}

async function runTool(toolName: string, input: unknown, io: CliIo): Promise<number> {
  const project = await openProject(io.cwd);
  const runner = createRunner();
  let run: RunRecord;
  try {
    run = await runner.run(project, toolName, input);
  } finally {
    await runner.close();
  }
  if (run.status === "failed") {
    io.stderr(`Run ${run.id} ${run.tool.name} failed:\n${run.error?.message ?? "unknown error"}\n`);
    return 1;
  }
  io.stdout(formatRun(run));
  return 0;
}
