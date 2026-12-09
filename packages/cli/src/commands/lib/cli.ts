import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  BLQ_MARKERS,
  initProject,
  pkhVersion,
  ProjectError,
  RBridgeError,
  RequirementsError,
  RerunError,
  ToolInputError,
  ToolPreviewError,
} from "@pkh/core";
import { ProviderError, TranscriptError } from "@pkh/harness";
import { chat } from "./chat.ts";
import { parseCovariateOptions } from "./covariate-options.ts";
import { parseDiagnoseOptions } from "./diagnose-options.ts";
import { doctor } from "./doctor.ts";
import { parseFitOptions } from "./fit-options.ts";
import { parseLibraryOptions } from "./library-options.ts";
import { parseSimulateOptions } from "./simulate-options.ts";
import { parseDoseOptions } from "./dose-options.ts";
import { importDataset } from "./import.ts";
import { parseImportOptions } from "./import-options.ts";
import type { CliIo } from "./io.ts";
import { login, logout } from "./login.ts";
import { compareModels, listModels, selectModel } from "./models.ts";
import { parseNcaOptions } from "./nca-options.ts";
import { parseReportOptions } from "./report-options.ts";
import { report, withRunner } from "./run.ts";
import { listRuns, rerunRun, showRun } from "./runs.ts";
import { UsageError } from "./usage.ts";

const USAGE = `Usage: pkh [options]           Chat with the Agent about the Project in this folder.
       pkh <command> [options] Run a Tool directly, with no AI.

Chat options (each defaults to your last choice, then to Anthropic's default):
  --provider <name>        anthropic, openai, or an OpenAI-compatible service: ollama,
                           openrouter, deepseek, groq, gemini or custom.
  --language-model <id>    The language model to use; required for OpenAI-compatible services.
  --base-url <url>         The service's base URL (OpenAI-compatible services; required for custom).
  --spending-limit <usd>   Ask before the session spends more than this many US dollars.
  --resume <transcript>    Continue a saved conversation: a transcript's id (its file name in
                           the Project's transcripts/ folder, without .jsonl), or last.

Commands:
  init [folder]          Create a Project (a git repository) in folder, or here.
  import <file>          Import a CSV or TSV file as the Project's Dataset. Suggests a column
                         mapping from the column names for you to confirm, shows what
                         de-identification will change, then asks before writing. The
                         mapping used is saved in the Project as dataset/mapping.json.
      --origin <origin>    Where the records came from: patient-derived, public or simulated.
      --unit <COL=unit>    Unit of a value column; repeat for TIME, DV, AMT and every covariate.
      --map <STD=column>   Take standard column STD (ID, TIME, DV, AMT, EVID, MDV, CMT, DUR,
                           BLQ, LLOQ) from the file's column; repeat as needed. DUR is each
                           infusion's duration, in TIME's unit.
      --mapping-file <f>   Read the mapping, units and other import settings from a JSON
                           file, such as a Project's dataset/mapping.json. Options given
                           on the command line take precedence.
      --dose <amount>      For a time–concentration table without dose records: one dose of
                           this amount (in AMT's unit, given with --unit AMT=...) per subject.
                           Without an ID column the table is one subject.
      --dose-time <t>      When that dose was given, in TIME's unit (default 0).
      --route <route>      How the doses were given: extravascular, iv-bolus or iv-infusion.
                           NCA and Model fitting use it.
      --blq-marker <text>  Text that means below the limit of quantification in the DV
                           column, besides ${BLQ_MARKERS.join(", ")}
                           and "<" with the limit, such as <0.5; repeat as needed. Map a BLQ
                           flag column with --map BLQ=column.
      --lloq <value>       The lower limit of quantification, in DV's unit, for BLQ records
                           that do not state it.
      --drop <column>      Drop a column, such as one flagged as a suspected Identifier.
      --keep <column>      Keep a column flagged as a suspected Identifier.
      --date-order <dmy|mdy>  Day or month first, for dates like 02/03/2024.
      -y, --yes            Import without asking once nothing is left to decide.
  profile [file]         Profile the Dataset: counts, units, missing values, sampling times and
                         summary statistics per column (aggregates only), with mean and
                         individual concentration–time plots saved in profile/.
                         With a file: profile that original CSV or TSV file before import, per
                         column its kind, header unit, missing values and statistics, never
                         describing columns that may hold Identifiers; and suggest a mapping.
  nca                    NCA per subject with PKNCA, then summary statistics. Single dose:
                         Cmax, Tmax, AUClast, AUCinf, AUC%extrapolated, half-life, λz, CL, Vz.
                         Steady state (--tau): Cmax, Tmax, Cmin, Cτ, AUCτ, Cavg, fluctuation,
                         swing, half-life, λz, accumulation index, CLss, Vz.
      --route <route>      extravascular (CL/F and Vz/F), iv-bolus or iv-infusion. Default:
                           the route recorded at import, else extravascular.
      --infusion-duration <t>  Each infusion's duration (TIME unit), for iv-infusion doses
                           in a Dataset without a DUR column.
      --tau <t>            Dosing interval (TIME unit): analyse each subject's last dose at
                           steady state. Needed when subjects have more than one dose.
      --auc-method <m>     linear-up-log-down (default) or linear.
      --blq-rule <rule>    How BLQ records are handled, needed when the Dataset has them:
                           zero-then-missing, zero-then-lloq-half, all-zero or all-missing.
                           Without one, pkh nca says what each rule does.
      --lambda-z <ID=t,..> Fit λz for subject ID on the observations at these times after
                           the (last) dose (at least 3);
                           repeat per subject. Other subjects use PKNCA's automatic rule.
  diagnose <model>       Diagnose a fitted Model (a fitting Run's id, or <run>/<candidate>): CWRES,
                         NPDE, shrinkage, prediction errors and a VPC, as aggregates, with
                         goodness-of-fit, individual-fit, random-effect and VPC plots kept in
                         the Run's folder.
      --simulations <n>    Simulations for the VPC and NPDE (default 500).
      --seed <n>           The simulations' seed (default 1), recorded.
      --bins <n>           VPC time bins of about equal counts (default: one per sampling
                           time when there are at most 12, else 8).
      --breaks <t1,t2,..>  VPC time bin boundaries in TIME's unit, in place of --bins.
  fit <spec.json>        Fit a Population PK Model, given as a Model Specification (JSON), to
                         the Dataset with nlmixr2. Initial values it leaves out are derived
                         from the Dataset. Shows typical values with RSE and 95% CI, CV% and
                         shrinkage, OFV, AIC and BIC; the fitted Model as code and the
                         predictions are saved as the Run's own files.
      --estimation <m>     focei (default) or saem.
      --seed <n>           SAEM's random seed (default 1).
      --blq <handling>     drop or censored, needed when the Dataset has BLQ records.
      --infusion-duration <t>  Each infusion's duration (TIME unit), for an iv-infusion
                           Dataset without a DUR column.
      --based-on <model>   The Model this one was derived from, such as 0007.
      --time-limit <min>   Stop the fit after this many minutes (default 60).
  simulate <file.json>   Simulate candidate Regimens from a fitted Model and report each one's
                         probability of target attainment (PTA) and exposure percentiles. The
                         file gives the model (such as 0003 or 0005/two-cmt), regimens,
                         duration, targets, and optionally population and uncertainty, as the
                         simulate-regimen Tool takes them. Concentration percentiles over
                         time are saved as the Run's own file. Not for clinical use.
      --seed <n>           The simulation's random seed (default 1), recorded.
      --time-limit <min>   Stop the simulation after this many minutes (default 60).
  library [drug]         The Published Model library for Dose Individualization: without a
                         drug, the drugs and their Published Models; with one, its targets
                         with their sources, its practical doses and intervals, and each
                         Published Model's source, population, the patient inputs it asks
                         for, its covariates and the paper's results it reproduces.
      --reproduce          Compute those results in R and compare them with the papers'.
  dose <file.json>       Not for clinical use. One patient's Dosing Ranges from the Published
                         Models: for each of the drug's practical intervals, the doses on its
                         dose step whose steady-state exposure meets every target, a priori or,
                         with measured levels, Bayesian, and whether the Models agree. The file
                         gives the drug and the patient's inputs with units, doses and levels at
                         a day and clock time, and optionally models (Published Model ids, see
                         \`pkh library <drug>\`; default: those whose population takes the
                         patient), targets with their sources, intervals and uncertainty, as
                         the individualize-dose Tool takes them.
      --seed <n>           The random seed for uncertainty samples (default 1), recorded.
      --time-limit <min>   Stop after this many minutes (default 10).
  report <run>           Build the report of an nca or simulate-regimen Run, such as
                         \`pkh report 0002\`, in Markdown and as one self-contained HTML file
                         with its plots, under reports/. Every number in it is filled in from
                         the Runs it reports.
      --model <model>      Instead, the Population PK report of a fitted Model, such as 0007.
      --diagnosis <run>    With --model: the diagnose-model Run whose summary and plots it shows.
      --selection <run>    With --model: the select-model Run that chose it, with its reason.
      --narrative <file>   A JSON file of narrative by section (summary, diagnostics,
                           modelBuilding, discussion): words only, no digits.
  models                 Show the Model History: each fitted Model (and failed fit) under the
                         Model it was derived from, with its OFV, AIC, BIC and number of
                         estimated parameters; * marks the Current Model.
  covariates <model>     Stepwise covariate search from a fitted base Model: forward inclusion
                         adds the effect with the lowest likelihood-ratio p-value while it is
                         below 0.05, then backward elimination removes the effect whose removal
                         has the highest p-value while it is at least 0.01. Each step's Models
                         are fitted in parallel as the base Model was (estimation, BLQ
                         handling, infusion duration); every Model is in
                         \`pkh models\` as <run>/<name>. Does not change the Current Model.
      --effect <PARAM~COLUMN:FORM[@REF]>  An effect to test, such as CL~WT:power,
                           VC~AGE:linear@40 or CL~SEX:categorical@0; repeat for each.
      --forward <p>        Forward inclusion level (default 0.05).
      --backward <p>       Backward elimination level (default 0.01).
      --time-limit <min>   Stop the search after this many minutes (default 240).
  compare <A> <B>        Compare two Models, such as \`pkh compare 0004 0007\`: the change in
                         OFV, AIC, BIC and estimated parameters, and the likelihood-ratio
                         test when B is A plus covariate effects (or the other way round).
  select <model>         Make a Model the Current Model; choosing an earlier one rolls back,
                         deleting nothing. Writes models/current.json. Asks first.
      --reason <text>      Why it is chosen (required); recorded with the choice.
      -y, --yes            Choose it without asking.
  runs                   List the Project's Runs, oldest first.
  show <run>             Show one Run: its input, software versions, files, standalone R
                         script, and its results or error.
  rerun <run>            Run a Run's Tool again with its recorded input, on the Project as
                         it was then, and report whether everything matches exactly or
                         what differs. Records nothing.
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
      case "profile": {
        // With a file: the pre-import Profile of that file; without: the Dataset's.
        const file = parseProfileFile(rest, io.cwd);
        return file === undefined
          ? await runTool("profile-dataset", {}, io)
          : await runTool("profile-file", { file }, io);
      }
      case "nca":
        return await runTool("nca", parseNcaOptions(rest), io);
      case "diagnose":
        return await runTool("diagnose-model", parseDiagnoseOptions(rest), io);
      case "fit":
        return await runTool("fit-model", await parseFitOptions(rest, io.cwd), io);
      case "simulate":
        return await runTool("simulate-regimen", await parseSimulateOptions(rest, io.cwd), io);
      case "dose":
        return await runTool("individualize-dose", await parseDoseOptions(rest, io.cwd), io);
      case "library":
        return await runTool("published-models", parseLibraryOptions(rest), io);
      case "report":
        return await runTool("report", await parseReportOptions(rest, io.cwd), io);
      case "runs":
        return await listRuns(rest, io);
      case "models":
        return await listModels(rest, io);
      case "covariates":
        return await runTool("covariate-search", parseCovariateOptions(rest), io);
      case "compare":
        return await compareModels(rest, io);
      case "select":
        return await selectModel(rest, io);
      case "show":
        return await showRun(rest, io);
      case "rerun":
        return await rerunRun(rest, io);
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
      error instanceof RerunError ||
      error instanceof RBridgeError ||
      error instanceof RequirementsError ||
      error instanceof ProviderError ||
      error instanceof TranscriptError ||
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

/** `pkh profile [file]`: the original file to profile before import, as an absolute path. */
function parseProfileFile(args: readonly string[], cwd: string): string | undefined {
  const { positionals } = parseArgs({ args: [...args], options: {}, allowPositionals: true });
  const [file, ...extra] = positionals;
  if (extra.length > 0) {
    throw new UsageError("pkh profile takes at most one file: the original file to profile.");
  }
  return file === undefined ? undefined : resolve(cwd, file);
}

async function runTool(toolName: string, input: unknown, io: CliIo): Promise<number> {
  return report(
    await withRunner(io, (project, runner, signal) =>
      runner.run(project, toolName, input, { signal }),
    ),
    io,
  );
}
