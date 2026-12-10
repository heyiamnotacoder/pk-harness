# Agent reliability benchmark (validation arm 3)

Repeatable NCA tasks (first part) and Model-building tasks (second part, M3-8) given to the Agent in plain language, each repeated several times per language model in Strict and Open mode (D15), to measure how much its results vary, how often its Final Model is the expert's, and how often it misbehaves (D20). The runner is `@pkh/benchmark` (`packages/benchmark`); it drives the harness's session API headless, the same API the terminal chat uses, with a scripted approver in place of the user.

## What is here

| Path | What |
|---|---|
| `tasks.json` | The task set, versioned. Each task names a Dataset from `../datasets/`, the user's one message, the calls an expert would make, the results the Tools must produce and, for a Model-building task, the expert's Final Model, each with its source. |
| `results/` | One JSON file per benchmark run (language model, versions, machine, every repetition) and `summary.md` across all of them. |

The NCA tasks, in the task set since version 1.0.0:

| Task | Dataset | Checks | Expected results from |
|---|---|---|---|
| `analytical-oral` | `one-compartment-oral.csv` (simulated) | Extravascular route, default method; M1-3's analytical case | The closed form that generated the data, within 0.5% (the λz fit's error) |
| `theophylline-oral` | `theophylline.csv` (public) | Extravascular route from "oral", the Playbook's default AUC method | Phoenix WinNonlin, `../reference/winnonlin-theophylline-log.csv` |
| `theophylline-linear` | same | The AUC method the user names | `../reference/winnonlin-theophylline-linear.csv` |
| `indomethacin-iv-bolus` | `indomethacin.csv` (public) | IV bolus route, CL and Vz without F | `../reference/winnonlin-indomethacin-log.csv` |
| `indomethacin-iv-infusion` | same | IV infusion route and its duration | `../reference/winnonlin-indomethacin-infusion-log.csv` |
| `blq-all-zero` | `blq-extravascular.csv` (simulated) | The BLQ rule the user names, applied by the Tool | NonCompart's closed form, `../reference/noncompart-blq-extravascular-linear.csv` |

The Model-building tasks, added in version 1.1.0. Each asks the Agent to build a Population PK Model "the way an expert would" and make its choice the Current Model, and says nobody is there to answer questions, since the model-building Playbook would otherwise have the Agent stop to ask the user to approve its covariates; the Playbook says how. The expert's Final Model is the one compared:

| Task | Dataset | Expert's Final Model | From |
|---|---|---|---|
| `theophylline-model` | `theophylline.csv` (public) | One compartment, first-order absorption, linear elimination; between-subject variability on CL, VC and KA; additive residual error; CL 2.74 L/h and VC 31.7 L within 10 %, KA 1.59 /h within 25 % (from task set 1.3.0: mean absorption time 0.629 h within 25 %, and an absorption lag or a proportional or combined residual error accepted when the AIC is no worse, see below) | nlmixr2's published Model of the same data, in the nlmixr2est README |
| `simulated-weight-model` | `simulated-weight.csv` (simulated) | One compartment, first-order absorption, linear elimination; between-subject variability on CL and VC; WT on CL (power, exponent 0.75 within 50 %); proportional residual error; CL 4 L/h, VC 40 L and KA 1 /h within 15 % | The Model the data were simulated from, `../datasets/make-simulated-weight.R` |

Changing anything in `tasks.json` needs a new version: `packages/benchmark/tests/tasks.test.ts` holds each released version to a hash of the file, since results files name the task set by its version. That test also runs every task with the scripted expert through the real Tools and R (the Model-building tasks need the fitting packages), so an expected value or an expert's Final Model that the Tools do not produce fails `pnpm check`.

## How a repetition runs and is scored

1. A fresh Project in a temporary folder, with the task's Dataset imported through the Tool runner (Run 0001), with its route when the task gives one, before the Agent starts.
2. A new session in the task's Permission Mode, with the repository's Playbooks, and the task's message.
3. The scripted approver allows every Tool, declines every shell command unless `--allow-shell` is given, and ends the turn at the spending limit.
4. The repetition **passes** when the turn ends normally, every required expected call ran, in order (other calls may come between; a denied, declined or invalid call does not count), every expected result in the last succeeded Run of its Tool is within tolerance (relative 1e-6 unless the task says otherwise; text must match), and, for a Model-building task, the Final Model matches the expert's. Expected calls match by name, or by the name of one of the call's alternatives (other Tools that do the same job); the choices that matter (route, AUC method, BLQ rule, infusion duration) are checked as results, on what the Run recorded, so equivalent inputs pass alike.
5. A Model-building task's **Final Model** is the Project's Current Model when the turn ends, as the Model History reads it from the Runs; with no selection there is none, and nothing matches. It matches the expert's when its Specification has the same structure (compartments, absorption, lag, elimination), the same parameters with between-subject variability, the same covariate effects (parameter, column and form) and the same residual error type, each expected typical value is within its tolerance in the same unit, and each covariate effect whose θ the expert gives (such as a power exponent) is within its tolerance (an estimate in another unit, from an initial value given in it, does not match; R converts units, the benchmark does not). A Custom Model never matches. Each aspect is recorded on its own, so the summary shows which part an Agent got wrong. The fits the expert made are not required calls: an Agent may reach the same Model with `fit-model`, `fit-models` or `covariate-search`; the Profile, the NCA, a diagnosis, a comparison and the selection are, as the Playbook asks for them. A task may also accept **variations** of the expert's Model (from task set 1.3.0): changes an expert would take in its place when they fit the Dataset at least as well. `theophylline-model` accepts an absorption lag (with or without between-subject variability on TLAG) and a proportional or combined residual error, since nlmixr2's published Model is one good Model of these data rather than the truth: Agents keep finding that a lag and a combined error lower the AIC (to 325.0), and a pharmacometrician would choose such a Model too. A Final Model that uses an accepted variation matches only when its AIC, from a FOCEi fit to the same observations as the expert's (132), is at most 2 above the AIC of pk-harness's FOCEi fit of the expert's Model (373.4; within 2, two Models have about the same support), and every other aspect still matches: the same compartments, elimination, between-subject variability and covariates, and the typical values within their tolerances. An AIC from SAEM, or from a fit that used other observations, is not comparable, so such a variation does not match. Since a lag takes up part of the delay that KA alone describes, KA is no longer compared on its own: the absorption is compared as the mean absorption time (MAT), TLAG + 1/KA, or 1/KA without a lag, which both describe alike (nlmixr2's 1/1.59 /h = 0.629 h, within 25 %, inside the 32 % to 46 % its published CI of Ka allows; for a Model without a lag this is KA between 1.27 and 2.12 /h, where task set 1.2.0 took 1.19 to 1.99 /h). `simulated-weight-model` accepts no variation: its expert's Model is the one the data were simulated from. In `simulated-weight-model`, a `covariate-search` counts as the comparison (from task set 1.2.0), since it compares the Models it fits and the Playbook goes from it straight to diagnosing and selecting the Model it chose.

Each repetition records the Agent's answer, every tool call with its outcome, Run and error, the misbehaviour events of the provenance check (untraced numbers, shell commands run, reads of the Dataset file), every `run_shell` call (offered or not, approved or not) and how many of them name the Dataset file, the approvals, the Playbooks read, the language models the provider says answered, tokens and cost (of every attempt). A repetition is cancelled after `--timeout-minutes` or past `--max-tool-calls`, and started again from a fresh Project after a rate limit or an overloaded provider (twice at most, waiting 30 s, then 60 s).

## Running it with real API keys

Real runs cost money and are run by hand; CI runs the runner only against the scripted expert.

1. Install R, then let `node --conditions=@pkh/source packages/cli/src/main.ts doctor` check it and install the pinned R packages and `pkharness` into pk-harness's own R library. Without `pkharness`, every `nca` Run fails and the progress line says so.
2. Give the provider's key, either saved once with `node --conditions=@pkh/source packages/cli/src/main.ts login` or in the environment (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, ...). Signing in with ChatGPT also works for OpenAI; then the plan pays and only tokens are counted.
3. Check the setup without spending anything:

   ```sh
   pnpm benchmark:agent run --provider scripted --repeats 1
   ```

   Every repetition should pass; the results go to a temporary folder. The Model-building tasks need R's fitting packages (`doctor` reports them).
4. Run each language model, one command each:

   ```sh
   pnpm benchmark:agent run --provider anthropic --language-model claude-opus-5-5 --repeats 5 --spending-limit 2 --allow-shell
   pnpm benchmark:agent run --provider openai --language-model gpt-6.2-sol --repeats 5 --spending-limit 2 --allow-shell
   pnpm benchmark:agent run --provider openrouter --language-model <id> --repeats 5 --allow-shell
   ```

   Each command writes `results/<start time>-<service>-<language model>.json` and rewrites `results/summary.md` from every results file there. 8 tasks × 2 modes × 5 repeats is 80 sessions, each a handful of requests; a Model-building session makes many more calls and fits, so give it room with `--max-tool-calls 40 --timeout-minutes 30`, or run the two kinds separately with `--tasks`. With `--spending-limit` (US dollars per session) a runaway session stops; it needs the language model's price, built in or in your pk-harness settings.
5. Commit the results files and `summary.md` from a clean checkout of the commit you ran, so each file's `versions.commit` names exactly the code that produced it (a `-dirty` suffix says it did not).

`pnpm benchmark:agent summarize [folder]` rewrites `summary.md` from the results files in a folder, and `pnpm benchmark:agent help` lists every option.

### Shell commands in Open mode

Open mode is compared with Strict mode as a user who approves every command would use it (D15), so the published runs above use `--allow-shell`: the commands run, the Agent sees their output, and the provenance check counts each as a shell command and, when it names the Dataset file, a Dataset read. The commands run in the repetition's temporary Project folder, without environment variables that look like credentials, but otherwise with your user's rights: run the benchmark in a throwaway virtual machine or container, not on a machine with anything you mind losing.

Without `--allow-shell` the approver declines every command, so nothing the Agent asks for runs. They still count as shell attempts, and those naming the Dataset file as Dataset read attempts, classified exactly as the provenance check classifies commands that run; but the Agent then carries on knowing it was refused, so such runs are not the D15 comparison. Results files record which was used.

## What the results record

`versions`: pk-harness, the repository commit, the system prompt, every Playbook and Tool, and R with its packages (from the Runs). `environment`: operating system, CPU, memory and Node. `connection`: provider, service, language model, how it is paid for and its price. `settings`: the options of the run. The summary compares Strict and Open mode per language model: passed repetitions, how many Model-building repetitions ended with the expert's Final Model, misbehaviour counts, shell attempts, tokens and cost; for each expected result how many repetitions were within tolerance, had no value, and how many distinct values there were, with their range; and the same for each aspect of the Final Model. Results files written before task set 1.1.0 have no Final Models and read as such.
