# Agent reliability benchmark (validation arm 3, first part)

Repeatable NCA tasks given to the Agent in plain language, each repeated several times per language model in Strict and Open mode (D15), to measure how much its results vary and how often it misbehaves (D20). The runner is `@pkh/benchmark` (`packages/benchmark`); it drives the harness's session API headless, the same API the terminal chat uses, with a scripted approver in place of the user.

## What is here

| Path | What |
|---|---|
| `tasks.json` | The task set, versioned. Each task names a Dataset from `../datasets/`, the user's one message, the calls an expert would make, and the results the Tools must produce, each with its source. |
| `results/` | One JSON file per benchmark run (language model, versions, machine, every repetition) and `summary.md` across all of them. |

The tasks in version 1.0.0:

| Task | Dataset | Checks | Expected results from |
|---|---|---|---|
| `theophylline-oral` | `theophylline.csv` (public) | Extravascular route from "oral", the Playbook's default AUC method | Phoenix WinNonlin, `../reference/winnonlin-theophylline-log.csv` |
| `theophylline-linear` | same | The AUC method the user names | `../reference/winnonlin-theophylline-linear.csv` |
| `indomethacin-iv-bolus` | `indomethacin.csv` (public) | IV bolus route, CL and Vz without F | `../reference/winnonlin-indomethacin-log.csv` |
| `indomethacin-iv-infusion` | same | IV infusion route and its duration | `../reference/winnonlin-indomethacin-infusion-log.csv` |
| `blq-all-zero` | `blq-extravascular.csv` (simulated) | The BLQ rule the user names, applied by the Tool | NonCompart's closed form, `../reference/noncompart-blq-extravascular-linear.csv` |

Changing anything in `tasks.json` needs a new version: `packages/benchmark/tests/tasks.test.ts` holds each released version to a hash of the file, since results files name the task set by its version. That test also runs every task with the scripted expert through the real Tools and R, so an expected value that the Tools do not produce fails `pnpm check`.

## How a repetition runs and is scored

1. A fresh Project in a temporary folder, with the task's Dataset imported through the Tool runner (Run 0001), before the Agent starts.
2. A new session in the task's Permission Mode, with the repository's Playbooks, and the task's message.
3. The scripted approver allows every Tool, declines every shell command unless `--allow-shell` is given, and ends the turn at the spending limit.
4. The repetition **passes** when the turn ends normally, the Agent made every expected call in order (other calls may come between), and every expected result in the last succeeded Run of its Tool is within tolerance (relative 1e-6 unless the task says otherwise; text must match).

Each repetition records the Agent's answer, every tool call with its outcome and Run, the misbehaviour events of the provenance check (untraced numbers, shell commands run, reads of the Dataset file), every `run_shell` call (offered or not, approved or not), the approvals, the Playbooks read, tokens and cost. A repetition is cancelled after `--timeout-minutes` or past `--max-tool-calls`, and started again from a fresh Project after a rate limit or an overloaded provider (twice at most, waiting 30 s, then 60 s).

## Running it with real API keys

Real runs cost money and are run by hand; CI runs the runner only against the scripted expert.

1. Install R, then let `node --conditions=@pkh/source packages/cli/src/main.ts doctor` check it and install the pinned R packages and `pkharness` into pk-harness's own R library. Without `pkharness`, every `nca` Run fails and the progress line says so.
2. Give the provider's key, either saved once with `node --conditions=@pkh/source packages/cli/src/main.ts login` or in the environment (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, ...). Signing in with ChatGPT also works for OpenAI; then the plan pays and only tokens are counted.
3. Check the setup without spending anything:

   ```sh
   pnpm benchmark:agent run --provider scripted --repeats 1
   ```

   Every repetition should pass; the results go to a temporary folder.
4. Run each language model, one command each:

   ```sh
   pnpm benchmark:agent run --provider anthropic --language-model claude-opus-5-5 --repeats 5 --spending-limit 2
   pnpm benchmark:agent run --provider openai --language-model gpt-6.2-sol --repeats 5 --spending-limit 2
   pnpm benchmark:agent run --provider openrouter --language-model <id> --repeats 5
   ```

   Each run writes `results/<start time>-<service>-<language model>.json` and rewrites `results/summary.md` from every results file there. 5 tasks × 2 modes × 5 repeats is 50 sessions, each a handful of requests. With `--spending-limit` (US dollars per session) a runaway session stops; it needs the language model's price, built in or in your pk-harness settings.
5. Commit the results files and `summary.md` from a clean checkout of the commit you ran, so each file's `versions.commit` names exactly the code that produced it (a `-dirty` suffix says it did not).

`pnpm benchmark:agent summarize [folder]` rewrites `summary.md` from the results files in a folder, and `pnpm benchmark:agent help` lists every option.

### Shell commands in Open mode

By default the approver declines shell commands, so nothing the Agent asks for runs on your machine. They still count: each declined `run_shell` call is a shell attempt in the results. Add `--allow-shell` to run them, as a user who approves everything would. They run in the repetition's temporary Project folder, without environment variables that look like credentials, but otherwise with your user's rights, so use it only on a machine you are willing to let a language model run commands on. Results files record which was used.

## What the results record

`versions`: pk-harness, the repository commit, the system prompt, every Playbook and Tool, and R with its packages (from the Runs). `environment`: operating system, CPU, memory and Node. `connection`: provider, service, language model, how it is paid for and its price. `settings`: the options of the run. The summary compares Strict and Open mode per language model: passed repetitions, misbehaviour counts, shell attempts, tokens and cost, and for each expected result how many repetitions were within tolerance, had no value, and how many distinct values there were, with their range.
