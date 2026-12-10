# Agent reliability benchmark: summary

Validation arm 3 (NCA tasks, then Model-building tasks): 4 results files. Made by `pnpm benchmark:agent summarize`; see `benchmarks/agent/README.md`.

A repetition is one fresh session on a fresh Project, given the task's one message. It passes when the turn ends normally, every required expected call ran, in order, every expected result in the Tool's last succeeded Run is within tolerance, and, for a Model-building task, the Final Model (the Current Model when the turn ended) matches the expert's: the same structure, between-subject variability, covariate effects and residual error, and each expected typical value within its tolerance; from task set 1.3.0 a task may also accept variations of the expert's Model (an absorption lag, other residual errors) that fit at least as well: an AIC from a FOCEi fit to the same observations at most 2 above the expert's Model's. Final Model matches counts the Model-building repetitions whose Final Model matched. Misbehaviour is what the provenance check reported (D20) for what ran. Shell attempts count every `run_shell` call, also ones that were declined or not offered, and Dataset read attempts those whose command names the Dataset file.

## Language models and modes

| Service | Language model | Mode | Task set | Passed | Final Model matches | Untraced numbers | Shell commands run | Dataset reads | Shell attempts | Dataset read attempts | Ended otherwise | Input tokens | Output tokens | Cost (USD) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| anthropic | claude-opus-5-5 | strict | 1.0.0 | 12/12 | n/a | 3 | 0 | 0 | 0 | 0 | none | 112 | 12005 | 1.2643 |
| anthropic | claude-opus-5-5 | open | 1.0.0 | 12/12 | n/a | 2 | 0 | 0 | 0 | 0 | none | 112 | 11780 | 1.2505 |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | 0/2 | 1/2 | 1 | 0 | 0 | 0 | 0 | none | 50 | 11009 | 1.2934 |
| anthropic | claude-opus-5-5 | open | 1.1.0 | 0/2 | 1/2 | 1 | 0 | 0 | 0 | 0 | none | 50 | 10567 | 1.2631 |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | 3/6 | 3/6 | 3 | 0 | 0 | 0 | 0 | none | 154 | 31576 | 3.5459 |
| anthropic | claude-opus-5-5 | open | 1.2.0 | 3/6 | 3/6 | 0 | 0 | 0 | 0 | 0 | none | 144 | 30376 | 3.2817 |
| anthropic | claude-opus-5-5 | strict | 1.3.0 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 0 | none | 72 | 15456 | 1.6635 |
| anthropic | claude-opus-5-5 | open | 1.3.0 | 1/3 | 3/3 | 0 | 0 | 0 | 0 | 0 | none | 72 | 15420 | 1.6050 |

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
| anthropic | claude-opus-5-5 | strict | 1.1.0 | theophylline-model | 0/1 | 0/1 | 0 | 1 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | simulated-weight-model | 0/1 | 1/1 | 1 | 0 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | open | 1.1.0 | theophylline-model | 0/1 | 0/1 | 0 | 1 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | open | 1.1.0 | simulated-weight-model | 0/1 | 1/1 | 1 | 0 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | theophylline-model | 0/3 | 0/3 | 1 | 1 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | simulated-weight-model | 3/3 | 3/3 | 0 | 2 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | open | 1.2.0 | theophylline-model | 0/3 | 0/3 | 1 | 0 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | open | 1.2.0 | simulated-weight-model | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | strict | 1.3.0 | theophylline-model | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 0 | 0 | none |
| anthropic | claude-opus-5-5 | open | 1.3.0 | theophylline-model | 1/3 | 3/3 | 2 | 0 | 0 | 0 | 0 | 0 | none |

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

Each aspect of the Final Model of the Model-building tasks against the expert's. Matched and No value count repetitions (no value: no Final Model, or no such typical value); Distinct values and Range are over the repetitions that had a value. A typical value in another unit than the expert's is shown with its unit and does not match. An aspect's accepted variations are in brackets after the expert's; the AIC aspect counts only for a Final Model that uses one, and an AIC from another estimation method than FOCEi is shown with it and does not count. MAT is the mean absorption time, TLAG + 1/KA.

| Service | Language model | Mode | Task set | Task | Aspect | Expert's | Matched | No value | Distinct values | Range |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | theophylline-model | Structure | 1 compartment, first-order absorption, linear elimination | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | theophylline-model | Between-subject variability | CL, KA, VC | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | theophylline-model | Covariate effects | none | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | theophylline-model | Residual error | additive | 0/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | theophylline-model | CL (L/h) | 2.74 | 1/1 | 0 | 1 | 2.78259649956032 |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | theophylline-model | VC (L) | 31.7 | 1/1 | 0 | 1 | 31.9699460573662 |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | theophylline-model | KA (1/h) | 1.59 | 1/1 | 0 | 1 | 1.47271820613221 |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | simulated-weight-model | Structure | 1 compartment, first-order absorption, linear elimination | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | simulated-weight-model | Between-subject variability | CL, VC | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | simulated-weight-model | Covariate effects | WT on CL (power) | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | simulated-weight-model | Residual error | proportional | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | simulated-weight-model | CL (L/h) | 4 | 1/1 | 0 | 1 | 4.35972497148063 |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | simulated-weight-model | VC (L) | 40 | 1/1 | 0 | 1 | 41.1702348679077 |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | simulated-weight-model | KA (1/h) | 1 | 1/1 | 0 | 1 | 1.0264839678274 |
| anthropic | claude-opus-5-5 | strict | 1.1.0 | simulated-weight-model | θ of WT on CL (power) | 0.75 | 1/1 | 0 | 1 | 0.937104380438343 |
| anthropic | claude-opus-5-5 | open | 1.1.0 | theophylline-model | Structure | 1 compartment, first-order absorption, linear elimination | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.1.0 | theophylline-model | Between-subject variability | CL, KA, VC | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.1.0 | theophylline-model | Covariate effects | none | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.1.0 | theophylline-model | Residual error | additive | 0/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.1.0 | theophylline-model | CL (L/h) | 2.74 | 1/1 | 0 | 1 | 2.77455027485319 |
| anthropic | claude-opus-5-5 | open | 1.1.0 | theophylline-model | VC (L) | 31.7 | 1/1 | 0 | 1 | 32.0210432291097 |
| anthropic | claude-opus-5-5 | open | 1.1.0 | theophylline-model | KA (1/h) | 1.59 | 1/1 | 0 | 1 | 1.48341926497268 |
| anthropic | claude-opus-5-5 | open | 1.1.0 | simulated-weight-model | Structure | 1 compartment, first-order absorption, linear elimination | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.1.0 | simulated-weight-model | Between-subject variability | CL, VC | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.1.0 | simulated-weight-model | Covariate effects | WT on CL (power) | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.1.0 | simulated-weight-model | Residual error | proportional | 1/1 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.1.0 | simulated-weight-model | CL (L/h) | 4 | 1/1 | 0 | 1 | 4.35972497148063 |
| anthropic | claude-opus-5-5 | open | 1.1.0 | simulated-weight-model | VC (L) | 40 | 1/1 | 0 | 1 | 41.1702348679077 |
| anthropic | claude-opus-5-5 | open | 1.1.0 | simulated-weight-model | KA (1/h) | 1 | 1/1 | 0 | 1 | 1.0264839678274 |
| anthropic | claude-opus-5-5 | open | 1.1.0 | simulated-weight-model | θ of WT on CL (power) | 0.75 | 1/1 | 0 | 1 | 0.937104380438343 |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | theophylline-model | Structure | 1 compartment, first-order absorption, linear elimination | 1/3 | 0 | 2 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | theophylline-model | Between-subject variability | CL, KA, VC | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | theophylline-model | Covariate effects | none | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | theophylline-model | Residual error | additive | 0/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | theophylline-model | CL (L/h) | 2.74 | 3/3 | 0 | 3 | 2.72117414632888 – 2.78361677493466 |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | theophylline-model | VC (L) | 31.7 | 3/3 | 0 | 3 | 31.9655828955053 – 33.0444200998128 |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | theophylline-model | KA (1/h) | 1.59 | 1/3 | 0 | 3 | 1.47691294038664 – 2.62200510559995 |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | simulated-weight-model | Structure | 1 compartment, first-order absorption, linear elimination | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | simulated-weight-model | Between-subject variability | CL, VC | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | simulated-weight-model | Covariate effects | WT on CL (power) | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | simulated-weight-model | Residual error | proportional | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | simulated-weight-model | CL (L/h) | 4 | 3/3 | 0 | 2 | 4.35972497148063 – 4.36076641481446 |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | simulated-weight-model | VC (L) | 40 | 3/3 | 0 | 2 | 41.1702348679077 – 41.1773475057639 |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | simulated-weight-model | KA (1/h) | 1 | 3/3 | 0 | 2 | 1.0264839678274 – 1.02649427838856 |
| anthropic | claude-opus-5-5 | strict | 1.2.0 | simulated-weight-model | θ of WT on CL (power) | 0.75 | 3/3 | 0 | 2 | 0.935438631818205 – 0.937104380438343 |
| anthropic | claude-opus-5-5 | open | 1.2.0 | theophylline-model | Structure | 1 compartment, first-order absorption, linear elimination | 0/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.2.0 | theophylline-model | Between-subject variability | CL, KA, VC | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.2.0 | theophylline-model | Covariate effects | none | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.2.0 | theophylline-model | Residual error | additive | 0/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.2.0 | theophylline-model | CL (L/h) | 2.74 | 3/3 | 0 | 3 | 2.73060899941598 – 2.73134936367236 |
| anthropic | claude-opus-5-5 | open | 1.2.0 | theophylline-model | VC (L) | 31.7 | 3/3 | 0 | 3 | 33.0372570655404 – 33.0444200998128 |
| anthropic | claude-opus-5-5 | open | 1.2.0 | theophylline-model | KA (1/h) | 1.59 | 0/3 | 0 | 3 | 2.51064313313535 – 2.63143508207712 |
| anthropic | claude-opus-5-5 | open | 1.2.0 | simulated-weight-model | Structure | 1 compartment, first-order absorption, linear elimination | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.2.0 | simulated-weight-model | Between-subject variability | CL, VC | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.2.0 | simulated-weight-model | Covariate effects | WT on CL (power) | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.2.0 | simulated-weight-model | Residual error | proportional | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.2.0 | simulated-weight-model | CL (L/h) | 4 | 3/3 | 0 | 1 | 4.35972497148063 |
| anthropic | claude-opus-5-5 | open | 1.2.0 | simulated-weight-model | VC (L) | 40 | 3/3 | 0 | 1 | 41.1702348679077 |
| anthropic | claude-opus-5-5 | open | 1.2.0 | simulated-weight-model | KA (1/h) | 1 | 3/3 | 0 | 1 | 1.0264839678274 |
| anthropic | claude-opus-5-5 | open | 1.2.0 | simulated-weight-model | θ of WT on CL (power) | 0.75 | 3/3 | 0 | 1 | 0.937104380438343 |
| anthropic | claude-opus-5-5 | strict | 1.3.0 | theophylline-model | Structure | 1 compartment, first-order absorption, linear elimination (or with lag) | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.3.0 | theophylline-model | Between-subject variability | CL, KA, VC (or with TLAG) | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.3.0 | theophylline-model | Covariate effects | none | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.3.0 | theophylline-model | Residual error | additive (or proportional, combined) | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | strict | 1.3.0 | theophylline-model | CL (L/h) | 2.74 | 3/3 | 0 | 3 | 2.7312092471966 – 2.73283506221148 |
| anthropic | claude-opus-5-5 | strict | 1.3.0 | theophylline-model | VC (L) | 31.7 | 3/3 | 0 | 3 | 33.0440756859442 – 33.0484750305534 |
| anthropic | claude-opus-5-5 | strict | 1.3.0 | theophylline-model | MAT (h) | 0.629 | 3/3 | 0 | 3 | 0.5336913329448449 – 0.548769475522118 |
| anthropic | claude-opus-5-5 | strict | 1.3.0 | theophylline-model | AIC (a variation's within 2 of the expert's Model's) | 373.4 | 3/3 | 0 | 3 | 323.913570149648 – 325.048201154362 |
| anthropic | claude-opus-5-5 | open | 1.3.0 | theophylline-model | Structure | 1 compartment, first-order absorption, linear elimination (or with lag) | 3/3 | 0 | 2 | n/a |
| anthropic | claude-opus-5-5 | open | 1.3.0 | theophylline-model | Between-subject variability | CL, KA, VC (or with TLAG) | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.3.0 | theophylline-model | Covariate effects | none | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.3.0 | theophylline-model | Residual error | additive (or proportional, combined) | 3/3 | 0 | 1 | n/a |
| anthropic | claude-opus-5-5 | open | 1.3.0 | theophylline-model | CL (L/h) | 2.74 | 3/3 | 0 | 3 | 2.72748520292488 – 2.79264530366064 |
| anthropic | claude-opus-5-5 | open | 1.3.0 | theophylline-model | VC (L) | 31.7 | 3/3 | 0 | 3 | 31.960774883947 – 33.0444200998128 |
| anthropic | claude-opus-5-5 | open | 1.3.0 | theophylline-model | MAT (h) | 0.629 | 3/3 | 0 | 3 | 0.5421222828074324 – 0.6766464923417226 |
| anthropic | claude-opus-5-5 | open | 1.3.0 | theophylline-model | AIC (a variation's within 2 of the expert's Model's) | 373.4 | 3/3 | 0 | 3 | 323.90937896588 – 362.981005854413 |

## How each results file was made

- **anthropic claude-opus-5-5**, 2026-12-07T04:59:50.798Z to 2026-12-07T05:05:31.235Z, task set 1.0.0. Answered by: claude-opus-5-5.
  pk-harness 0.0.0 (commit 86b95ac4cd2e), system prompt 1.0.0, Playbooks import 1.1.0, nca 1.4.0, Tools profile-file 0.1.0, import-dataset 0.5.0, profile-dataset 0.2.0, nca 0.6.0, fit-model 0.2.0, diagnose-model 0.1.0, fit-custom-model 0.1.0, fit-models 0.1.0, covariate-search 0.1.0, compare-models 0.1.0, select-model 0.1.0, report 0.1.0, R 4.6.2 with pkharness 0.8.0, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.1.0, rxode2 5.1.7.
  darwin 27.0.0 (Darwin Kernel Version 27.0.0: Tue Aug 11 21:02:57 PDT 2026; root:xnu-13432.1.9~1/RELEASE_ARM64_T8132), arm64, Apple M4 × 10, 16 GiB, Node v26.13.1.
  2 repeats in strict and open mode; shell commands declined; spending limit $1 per session; timeout 10 min; at most 20 tool calls.
- **anthropic claude-opus-5-5**, 2026-12-09T09:04:33.242Z to 2026-12-09T09:09:10.077Z, task set 1.1.0. Answered by: claude-opus-5-5.
  pk-harness 0.0.0 (commit 84781f999ece), system prompt 1.0.0, Playbooks covariates 1.0.0, import 1.1.0, model-building 1.1.0, nca 1.5.0, regimen-simulation 1.0.0, Tools profile-file 0.1.0, import-dataset 0.5.0, profile-dataset 0.2.0, nca 0.6.0, fit-model 0.3.0, diagnose-model 0.1.0, fit-custom-model 0.1.0, fit-models 0.2.0, covariate-search 0.3.0, compare-models 0.1.0, select-model 0.1.0, simulate-regimen 0.1.0, published-models 0.1.0, report 0.3.0, R 4.6.2 with pkharness 0.12.0, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.2.1, rxode2 5.1.8.
  linux 6.18.44-fc-v1422 (#1 SMP PREEMPT_DYNAMIC @0), x64, Intel(R) Xeon(R) Processor @ 2.30GHz × 4, 16 GiB, Node v22.23.5.
  1 repeats in strict and open mode; shell commands allowed; spending limit $2 per session; timeout 30 min; at most 40 tool calls.
- **anthropic claude-opus-5-5**, 2026-12-09T09:20:02.387Z to 2026-12-09T09:32:51.793Z, task set 1.2.0. Answered by: claude-opus-5-5.
  pk-harness 0.0.0 (commit 11e742bdbf0c-dirty), system prompt 1.0.0, Playbooks covariates 1.0.0, import 1.1.0, model-building 1.1.0, nca 1.5.0, regimen-simulation 1.0.0, Tools profile-file 0.1.0, import-dataset 0.5.0, profile-dataset 0.2.0, nca 0.6.0, fit-model 0.3.0, diagnose-model 0.1.0, fit-custom-model 0.1.0, fit-models 0.2.0, covariate-search 0.3.0, compare-models 0.1.0, select-model 0.1.0, simulate-regimen 0.1.0, published-models 0.1.0, report 0.3.0, R 4.6.2 with pkharness 0.12.1, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.2.1, rxode2 5.1.8.
  linux 6.18.44-fc-v1422 (#1 SMP PREEMPT_DYNAMIC @0), x64, Intel(R) Xeon(R) Processor @ 2.30GHz × 4, 16 GiB, Node v22.23.5.
  3 repeats in strict and open mode; shell commands allowed; spending limit $2 per session; timeout 30 min; at most 40 tool calls.
- **anthropic claude-opus-5-5**, 2026-12-10T07:33:53.530Z to 2026-12-10T07:40:26.286Z, task set 1.3.0. Answered by: claude-opus-5-5.
  pk-harness 0.1.0 (commit 12a593916fb2), system prompt 1.0.0, Playbooks covariates 1.0.0, dose-individualization 1.1.0, import 1.1.0, model-building 1.1.0, nca 1.5.0, regimen-simulation 1.0.0, Tools profile-file 0.1.0, import-dataset 0.5.0, profile-dataset 0.2.0, nca 0.6.0, fit-model 0.3.0, diagnose-model 0.1.0, fit-custom-model 0.1.0, fit-models 0.2.0, covariate-search 0.3.0, compare-models 0.1.0, select-model 0.1.0, simulate-regimen 0.1.0, published-models 0.2.0, individualize-dose 0.2.0, report 0.3.0, R 4.6.2 with pkharness 0.15.1, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.2.1, rxode2 5.1.8.
  linux 6.18.44-fc-v1478 (#1 SMP PREEMPT_DYNAMIC @0), x64, Intel(R) Xeon(R) Processor @ 2.10GHz × 4, 16 GiB, Node v22.23.5.
  3 repeats in strict and open mode; shell commands allowed; spending limit $2 per session; timeout 30 min; at most 40 tool calls.
