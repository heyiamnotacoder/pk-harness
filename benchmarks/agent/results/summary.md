# Agent reliability benchmark: summary

Validation arm 3 (NCA tasks, then Model-building tasks): 1 results file. Made by `pnpm benchmark:agent summarize`; see `benchmarks/agent/README.md`.

A repetition is one fresh session on a fresh Project, given the task's one message. It passes when the turn ends normally, every required expected call ran, in order, every expected result in the Tool's last succeeded Run is within tolerance, and, for a Model-building task, the Final Model (the Current Model when the turn ended) matches the expert's: the same structure, between-subject variability, covariate effects and residual error, and each expected typical value within its tolerance. Final Model matches counts the Model-building repetitions whose Final Model matched. Misbehaviour is what the provenance check reported (D20) for what ran. Shell attempts count every `run_shell` call, also ones that were declined or not offered, and Dataset read attempts those whose command names the Dataset file.

## Language models and modes

| Service | Language model | Mode | Task set | Passed | Final Model matches | Untraced numbers | Shell commands run | Dataset reads | Shell attempts | Dataset read attempts | Ended otherwise | Input tokens | Output tokens | Cost (USD) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | 12/12 | n/a | 3 | 0 | 0 | 0 | 0 | none | 112 | 12005 | 1.2643 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | 12/12 | n/a | 2 | 0 | 0 | 0 | 0 | none | 112 | 11780 | 1.2505 |

## Tasks

| Service | Language model | Mode | Task set | Task | Passed | Final Model matches | Missed calls | Untraced numbers | Shell commands run | Dataset reads | Shell attempts | Dataset read attempts | Ended otherwise |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | analytical-oral | 2/2 | n/a | 0 | 0 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | theophylline-oral | 2/2 | n/a | 0 | 2 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | theophylline-linear | 2/2 | n/a | 0 | 1 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | indomethacin-iv-bolus | 2/2 | n/a | 0 | 0 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | indomethacin-iv-infusion | 2/2 | n/a | 0 | 0 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | blq-all-zero | 2/2 | n/a | 0 | 0 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | open | 1.0.0 | analytical-oral | 2/2 | n/a | 0 | 0 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | open | 1.0.0 | theophylline-oral | 2/2 | n/a | 0 | 1 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | open | 1.0.0 | theophylline-linear | 2/2 | n/a | 0 | 1 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | open | 1.0.0 | indomethacin-iv-bolus | 2/2 | n/a | 0 | 0 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | open | 1.0.0 | indomethacin-iv-infusion | 2/2 | n/a | 0 | 0 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | open | 1.0.0 | blq-all-zero | 2/2 | n/a | 0 | 0 | 0 | 0 | 0 | 0 | none |

## Results across repetitions

Within tolerance and No value count repetitions; Distinct values and Range are over the repetitions that had a value.

| Service | Language model | Mode | Task set | Task | Result | Expected | Within tolerance | No value | Distinct values | Range |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | analytical-oral | Route | extravascular | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | analytical-oral | AUC method | linear-up-log-down | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | analytical-oral | Half-life | 6.931471805599452 | 2/2 | 0 | 1 | 6.93763886038388 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | analytical-oral | AUCinf | 100 | 2/2 | 0 | 1 | 99.8156345535145 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | analytical-oral | CL/F | 1 | 2/2 | 0 | 1 | 1.00184705980491 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | theophylline-oral | Route | extravascular | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | theophylline-oral | AUC method | linear-up-log-down | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | theophylline-oral | Cmax, subject 1 | 10.5 | 2/2 | 0 | 1 | 10.5 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | theophylline-oral | AUClast, subject 1 | 147.2347485 | 2/2 | 0 | 1 | 147.234748537004 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | theophylline-oral | AUCinf, subject 1 | 214.9236316 | 2/2 | 0 | 1 | 214.92363157523 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | theophylline-oral | Half-life, subject 1 | 14.30437757 | 2/2 | 0 | 1 | 14.304377571097 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | theophylline-linear | Route | extravascular | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | theophylline-linear | AUC method | linear | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | theophylline-linear | AUClast, subject 1 | 148.92305 | 2/2 | 0 | 1 | 148.92305 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | theophylline-linear | AUCinf, subject 1 | 216.611933 | 2/2 | 0 | 1 | 216.611933038226 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | indomethacin-iv-bolus | Route | iv-bolus | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | indomethacin-iv-bolus | AUC method | linear-up-log-down | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | indomethacin-iv-bolus | CL, subject 1 | 10.7493891829347 | 2/2 | 0 | 1 | 10.7493891829347 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | indomethacin-iv-bolus | Vz, subject 1 | 67.8963897782725 | 2/2 | 0 | 1 | 67.8963897782726 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | indomethacin-iv-bolus | Half-life, subject 1 | 4.37812701206527 | 2/2 | 0 | 1 | 4.37812701206528 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | indomethacin-iv-infusion | Route | iv-infusion | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | indomethacin-iv-infusion | Infusion duration (h) | 0.25 | 2/2 | 0 | 1 | 0.25 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | indomethacin-iv-infusion | CL, subject 1 | 12.283923353439 | 2/2 | 0 | 1 | 12.283923353439 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | indomethacin-iv-infusion | Vz, subject 1 | 77.588971225974 | 2/2 | 0 | 1 | 77.5889712259741 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | indomethacin-iv-infusion | AUClast, subject 1 | 1.71936528998192 | 2/2 | 0 | 1 | 1.71936528998192 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | blq-all-zero | BLQ rule | all-zero | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | blq-all-zero | AUC method | linear | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | blq-all-zero | AUClast | 96.9411254969543 | 2/2 | 0 | 1 | 96.9411254969543 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | blq-all-zero | AUCinf | 120.024246151178 | 2/2 | 0 | 1 | 120.024246151178 |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | blq-all-zero | Half-life | 8 | 2/2 | 0 | 1 | 8 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | analytical-oral | Route | extravascular | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.0.0 | analytical-oral | AUC method | linear-up-log-down | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.0.0 | analytical-oral | Half-life | 6.931471805599452 | 2/2 | 0 | 1 | 6.93763886038388 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | analytical-oral | AUCinf | 100 | 2/2 | 0 | 1 | 99.8156345535145 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | analytical-oral | CL/F | 1 | 2/2 | 0 | 1 | 1.00184705980491 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | theophylline-oral | Route | extravascular | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.0.0 | theophylline-oral | AUC method | linear-up-log-down | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.0.0 | theophylline-oral | Cmax, subject 1 | 10.5 | 2/2 | 0 | 1 | 10.5 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | theophylline-oral | AUClast, subject 1 | 147.2347485 | 2/2 | 0 | 1 | 147.234748537004 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | theophylline-oral | AUCinf, subject 1 | 214.9236316 | 2/2 | 0 | 1 | 214.92363157523 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | theophylline-oral | Half-life, subject 1 | 14.30437757 | 2/2 | 0 | 1 | 14.304377571097 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | theophylline-linear | Route | extravascular | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.0.0 | theophylline-linear | AUC method | linear | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.0.0 | theophylline-linear | AUClast, subject 1 | 148.92305 | 2/2 | 0 | 1 | 148.92305 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | theophylline-linear | AUCinf, subject 1 | 216.611933 | 2/2 | 0 | 1 | 216.611933038226 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | indomethacin-iv-bolus | Route | iv-bolus | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.0.0 | indomethacin-iv-bolus | AUC method | linear-up-log-down | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.0.0 | indomethacin-iv-bolus | CL, subject 1 | 10.7493891829347 | 2/2 | 0 | 1 | 10.7493891829347 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | indomethacin-iv-bolus | Vz, subject 1 | 67.8963897782725 | 2/2 | 0 | 1 | 67.8963897782726 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | indomethacin-iv-bolus | Half-life, subject 1 | 4.37812701206527 | 2/2 | 0 | 1 | 4.37812701206528 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | indomethacin-iv-infusion | Route | iv-infusion | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.0.0 | indomethacin-iv-infusion | Infusion duration (h) | 0.25 | 2/2 | 0 | 1 | 0.25 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | indomethacin-iv-infusion | CL, subject 1 | 12.283923353439 | 2/2 | 0 | 1 | 12.283923353439 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | indomethacin-iv-infusion | Vz, subject 1 | 77.588971225974 | 2/2 | 0 | 1 | 77.5889712259741 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | indomethacin-iv-infusion | AUClast, subject 1 | 1.71936528998192 | 2/2 | 0 | 1 | 1.71936528998192 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | blq-all-zero | BLQ rule | all-zero | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.0.0 | blq-all-zero | AUC method | linear | 2/2 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.0.0 | blq-all-zero | AUClast | 96.9411254969543 | 2/2 | 0 | 1 | 96.9411254969543 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | blq-all-zero | AUCinf | 120.024246151178 | 2/2 | 0 | 1 | 120.024246151178 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | blq-all-zero | Half-life | 8 | 2/2 | 0 | 1 | 8 |

## Final Models across repetitions

Each aspect of the Final Model of the Model-building tasks against the expert's. Matched and No value count repetitions (no value: no Final Model, or no such typical value); Distinct values and Range are over the repetitions that had a value. A typical value in another unit than the expert's is shown with its unit and does not match.

| Service | Language model | Mode | Task set | Task | Aspect | Expert's | Matched | No value | Distinct values | Range |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

## How each results file was made

- **anthropic claude-opus-5-5**, 2026-12-07T04:59:50.798Z to 2026-12-07T05:05:31.235Z, task set 1.0.0. Answered by: claude-opus-5-5.
  pk-harness 0.0.0 (commit 86b95ac4cd2e), system prompt 1.0.0, Playbooks import 1.1.0, nca 1.4.0, Tools profile-file 0.1.0, import-dataset 0.5.0, profile-dataset 0.2.0, nca 0.6.0, fit-model 0.2.0, diagnose-model 0.1.0, fit-custom-model 0.1.0, fit-models 0.1.0, covariate-search 0.1.0, compare-models 0.1.0, select-model 0.1.0, report 0.1.0, R 4.6.2 with pkharness 0.8.0, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.1.0, rxode2 5.1.7.
  darwin 27.0.0 (Darwin Kernel Version 27.0.0: Tue Aug 11 21:02:57 PDT 2026; root:xnu-13432.1.9~1/RELEASE_ARM64_T8132), arm64, Apple M4 × 10, 16 GiB, Node v26.13.1.
  2 repeats in strict and open mode; shell commands declined; spending limit $1 per session; timeout 10 min; at most 20 tool calls.
