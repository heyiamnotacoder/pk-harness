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
  ToolPreviewError,
  type ImportDatasetPreview,
  type Project,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";
import { ProviderError } from "@pkh/harness";
import { chat } from "./chat.ts";
import { doctor } from "./doctor.ts";
import { formatImportPreview, formatRun } from "./format.ts";
import { parseImportOptions, type ImportOptions } from "./import-options.ts";
import type { CliIo } from "./io.ts";
import { login, logout } from "./login.ts";
import { parseNcaOptions } from "./nca-options.ts";
import { UsageError } from "./usage.ts";

const USAGE = `Usage: pkh [options]           Chat with the Agent about the Project in this folder.
       pkh <command> [options] Run a Tool directly, with no AI.

Chat options (each defaults to your last choice, then to Anthropic's default):
  --provider <name>        anthropic, openai, or an OpenAI-compatible service: ollama,
                           openrouter, deepseek, groq, gemini or custom.
  --language-model <id>    The language model to use; required for OpenAI-compatible services.
  --base-url <url>         The service's base URL (OpenAI-compatible services; required for custom).
  --spending-limit <usd>   Ask before the session spends more than this many US dollars.

Commands:
  init [folder]          Create a Project (a git repository) in folder, or here.
  import <file>          Import a CSV or TSV file as the Project's Dataset. Shows what
                         de-identification will change, then asks before writing.
      --origin <origin>    Where the records came from: patient-derived, public or simulated.
      --unit <COL=unit>    Unit of a value column; repeat for TIME, DV, AMT and every covariate.
      --map <STD=column>   Take standard column STD (ID, TIME, DV, AMT, EVID, MDV, CMT)
                           from the file's column; repeat as needed.
      --drop <column>      Drop a column, such as one flagged as a suspected Identifier.
      --keep <column>      Keep a column flagged as a suspected Identifier.
      --date-order <dmy|mdy>  Day or month first, for dates like 02/03/2024.
      -y, --yes            Import without asking once nothing is left to decide.
  nca                    NCA per subject with PKNCA, then summary statistics. Single dose:
                         Cmax, Tmax, AUClast, AUCinf, AUC%extrapolated, half-life, λz, CL, Vz.
                         Steady state (--tau): Cmax, Tmax, Cmin, Cτ, AUCτ, Cavg, fluctuation,
                         swing, half-life, λz, accumulation index, CLss, Vz.
      --route <route>      extravascular (default; CL/F and Vz/F), iv-bolus or iv-infusion.
      --infusion-duration <t>  How long each infusion ran (TIME unit); needed for iv-infusion.
      --tau <t>            Dosing interval (TIME unit): analyse each subject's last dose at
                           steady state. Needed when subjects have more than one dose.
      --auc-method <m>     linear-up-log-down (default) or linear.
      --lambda-z <ID=t,..> Fit λz for subject ID on the observations at these times after
                           the (last) dose (at least 3);
                           repeat per subject. Other subjects use PKNCA's automatic rule.
  doctor                 Check R, the compiler and the pinned R packages, and offer to fix them.
      -y, --yes            Apply the offered fixes without asking.
  login <service>        Sign in to an AI provider, saved outside any Project:
                           chatgpt uses your ChatGPT plan for OpenAI (opens your browser);
                           any other service (anthropic, openai, openrouter, ...) asks for an API key.
      --new-account        With chatgpt: sign in to a different ChatGPT account or workspace.
  logout <service>       Forget a service's API key, or sign out of ChatGPT.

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
        return await chat(rest, io);
      case "-h":
      case "--help":
      case "help":
        io.stdout(USAGE);
        return 0;
      case "-v":
      case "--version":
        io.stdout(`${pkhVersion}\n`);
        return 0;
      case "init":
        return await init(rest, io);
      case "import":
        return await importDataset(parseImportOptions(rest, io.cwd), io);
      case "doctor":
        return await doctor(rest, io);
      case "login":
        return await login(rest, io);
      case "logout":
        return await logout(rest, io);
      case "nca":
        return await runTool("nca", parseNcaOptions(rest), io);
      default:
        // Options before any command are the chat's.
        if (command.startsWith("-")) return await chat(argv, io);
        io.stderr(`Unknown command "${command}".\n\n${USAGE}`);
        return 1;
    }
  } catch (error) {
    if (
      error instanceof UsageError ||
      error instanceof ToolInputError ||
      error instanceof ToolPreviewError ||
      error instanceof ProjectError ||
      error instanceof RBridgeError ||
      error instanceof RequirementsError ||
      error instanceof ProviderError ||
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

/** Run a Tool in the Project around the current folder, with a runner that is always closed. */
async function withRunner<T>(io: CliIo, use: (project: Project, runner: ToolRunner) => Promise<T>) {
  const project = await openProject(io.cwd);
  const runner = createRunner();
  try {
    return await use(project, runner);
  } finally {
    await runner.close();
  }
}

function report(run: RunRecord, io: CliIo): number {
  if (run.status === "failed") {
    io.stderr(`Run ${run.id} ${run.tool.name} failed:\n${run.error?.message ?? "unknown error"}\n`);
    return 1;
  }
  io.stdout(formatRun(run));
  return 0;
}

async function runTool(toolName: string, input: unknown, io: CliIo): Promise<number> {
  return report(
    await withRunner(io, (project, runner) => runner.run(project, toolName, input)),
    io,
  );
}

/** Show the de-identification preview, then import only once nothing is undecided and the user confirms (D36). */
async function importDataset({ input, confirmed }: ImportOptions, io: CliIo): Promise<number> {
  return withRunner(io, async (project, runner) => {
    const preview = (await runner.preview(
      project,
      "import-dataset",
      input,
    )) as ImportDatasetPreview;
    io.stdout(formatImportPreview(preview));
    if (preview.suspected.length > 0) {
      io.stderr(
        "\nNothing was written. Decide on each suspected Identifier with --drop COLUMN or --keep COLUMN.\n",
      );
      return 1;
    }
    if (!preview.ready) {
      io.stderr("\nNothing was written. Fix the problems above and run pkh import again.\n");
      return 1;
    }
    if (!confirmed) {
      if (io.confirm === undefined) {
        io.stderr("\nNothing was written. Re-run with --yes to import without being asked.\n");
        return 1;
      }
      if (!(await io.confirm("\nWrite this de-identified Dataset to the Project? [y/N] "))) {
        io.stdout("Nothing was written.\n");
        return 1;
      }
    }
    io.stdout("\n");
    // The Run refuses the file if it changed after the user saw this preview.
    const confirmedInput = { ...input, previewedFingerprint: preview.sourceFingerprint };
    return report(await runner.run(project, "import-dataset", confirmedInput), io);
  });
}
