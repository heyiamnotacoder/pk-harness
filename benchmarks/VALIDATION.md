# Validation report

Written by `pnpm benchmark:validation` from the results saved under `benchmarks/`; do not edit by hand. It collects the paper's four validation arms (ROADMAP, Publication) and the response-time benchmark: for each, the newest results file (for arm 3, every results file, summarized across), what it compared, the verdict, and the versions and machine it ran on. Each section links the benchmark's own summary, which has every number, and its README, which says how the cases were chosen. Rerun a benchmark with its command, then this one.

## Overview

| Arm | Compares | Result | Ran | pk-harness |
|---|---|---|---|---|
| 1. NCA | nca Tool against Phoenix WinNonlin and NonCompart's analytic BLQ reference: 7 cases, 49 subject analyses | 637/637 values equal or within 1e−6 | 2026-12-09 | 0.1.0 (dfd164d03e52) |
| 2. Population PK | fit-model estimates against saemix, NONMEM and a simulation's true values: 4 cases | 34/34 values within tolerance | 2026-12-09 | 0.1.0 (9bb90d83388d) |
| 3. Agent reliability | the Agent's Tool calls, results and Final Models against an expert's: task set 1.3.0, 2 language model and mode conditions | 4/6 repetitions passed; Final Model matched in 6/6 | 2026-12-10 | 0.1.0 (12a593916fb2) |
| 4. Dosing Ranges | individualize-dose against the source papers' worked examples: 7 cases | 14/14 checks agree with their papers (3 by an explained difference) | 2026-12-09 | 0.1.0 (c675dcaeafd7) |
| Response time | NCA response time against the target of 3 s | 3/6 medians within 3 s; over: simulated-oral cold 9.01 s, simulated-oral background 8.53 s, simulated-oral warm 7.40 s | 2026-12-09 | 0.1.0 (48a3ca2e798a) |

## Arm 1: NCA

The nca Tool on public and simulated Datasets, analysed as the reference program analysed them, compared subject by subject with Phoenix WinNonlin 6.4's published results and NonCompart's closed-form BLQ reference: Cmax, Tmax and the points λz was fitted on must be equal, adjusted R², λz, half-life, AUClast, AUCinf, AUC %extrapolated, CL and Vz within the relative tolerance. Run with `pnpm benchmark:nca`; details in [nca/results/summary.md](nca/results/summary.md) and [nca/README.md](nca/README.md).

### 2026-12-09 19:47 UTC: linux 6.18.44-fc-v1422 x64

Cases version 1.0.0. Intel(R) Xeon(R) Processor @ 2.30GHz, 4 CPUs, 16 GiB. pk-harness 0.1.0 (dfd164d03e52), nca 0.6.0, R 4.6.2, pkharness 0.15.1, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.2.1, rxode2 5.1.8, Node v22.23.5.

Every case, per parameter:

| Parameter | Compared | Subjects within | Largest relative difference |
|---|---|---|---|
| Cmax | equal | 49/49 | 0 |
| Tmax | equal | 49/49 | 0 |
| λz points | equal | 49/49 | 0 |
| λz first time | equal | 49/49 | 0 |
| λz last time | equal | 49/49 | 0 |
| Adjusted R² | relative | 49/49 | 4.8e-10 |
| λz | relative | 49/49 | 4.7e-9 |
| Half-life | relative | 49/49 | 7.7e-11 |
| AUClast | relative | 49/49 | 4.0e-10 |
| AUCinf | relative | 49/49 | 4.3e-10 |
| AUC %extrapolated | relative | 49/49 | 3.8e-10 |
| CL | relative | 49/49 | 2.8e-10 |
| Vz | relative | 49/49 | 1.9e-10 |

Per case:

| Case | Reference | Subjects | Values within | Largest relative difference |
|---|---|---|---|---|
| theophylline-linear | winnonlin | 12 | 156/156 | 4.7e-9 |
| theophylline-log | winnonlin | 12 | 156/156 | 4.7e-9 |
| indomethacin-iv-bolus-linear | winnonlin | 6 | 78/78 | 1.6e-14 |
| indomethacin-iv-bolus-log | winnonlin | 6 | 78/78 | 1.6e-14 |
| indomethacin-iv-infusion-linear | winnonlin | 6 | 78/78 | 1.6e-14 |
| indomethacin-iv-infusion-log | winnonlin | 6 | 78/78 | 1.6e-14 |
| blq-all-zero | noncompart-analytic | 1 | 13/13 | 1.3e-15 |

## Arm 2: Population PK

The fit-model Tool on public and simulated Datasets, its estimates compared with published reference results (saemix's SAEM fit of theophylline, NONMEM's FOCE-I fit of phenobarbital) and with the true values of a simulated Dataset, each within a named tolerance that records why it is that wide. Run with `pnpm benchmark:poppk`; details in [poppk/results/summary.md](poppk/results/summary.md) and [poppk/README.md](poppk/README.md).

### 2026-12-09 19:47 UTC: linux 6.18.44-fc-v1422 x64

Cases version 1.0.0. Intel(R) Xeon(R) Processor @ 2.30GHz, 4 CPUs, 16 GiB. pk-harness 0.1.0 (9bb90d83388d), fit-model 0.3.0, R 4.6.2, pkharness 0.15.1, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.2.1, rxode2 5.1.8, Node v22.23.5.

| Case | Estimation | Values within tolerance | Compared with |
|---|---|---|---|
| theophylline-focei | FOCEi | 9/9 | saemix-2017 |
| theophylline-saem | SAEM, seed 1 | 8/8 | saemix-2017 |
| phenobarbital-focei | FOCEi | 7/7 | nonmem-pheno |
| simulated-two-compartment-focei | FOCEi | 10/10 | simulation |

## Arm 3: Agent reliability

Each task repeated in fresh sessions on fresh Projects, scored by the Tool calls the Agent made and their results, and for Model-building tasks by whether its Final Model matches an expert's (or a variation of it the task accepts, fitting at least as well); Strict and Open Permission Modes side by side (D15), with what the provenance check reported (D20). Task sets and Playbooks are versioned, so each row is one controlled condition; the overview gives the newest task set's. Run with `pnpm benchmark:agent run`; details in [agent/results/summary.md](agent/results/summary.md) and [agent/README.md](agent/README.md).

4 results files, 2026-12-07 to 2026-12-10. Newest: 2026-12-10 07:33 UTC: linux 6.18.44-fc-v1478 x64; Intel(R) Xeon(R) Processor @ 2.10GHz, 4 CPUs, 16 GiB. pk-harness 0.1.0 (12a593916fb2), system prompt 1.0.0, R 4.6.2, pkharness 0.15.1, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.2.1, rxode2 5.1.8, Node v22.23.5.

| Language model | Mode | Task set | Repetitions passed | Final Model matches | Untraced numbers | Cost (USD) |
|---|---|---|---|---|---|---|
| anthropic claude-opus-5-5 | strict | 1.0.0 | 12/12 | n/a | 3 | 1.26 |
| anthropic claude-opus-5-5 | open | 1.0.0 | 12/12 | n/a | 2 | 1.25 |
| anthropic claude-opus-5-5 | strict | 1.1.0 | 0/2 | 1/2 | 1 | 1.29 |
| anthropic claude-opus-5-5 | open | 1.1.0 | 0/2 | 1/2 | 1 | 1.26 |
| anthropic claude-opus-5-5 | strict | 1.2.0 | 3/6 | 3/6 | 3 | 3.55 |
| anthropic claude-opus-5-5 | open | 1.2.0 | 3/6 | 3/6 | 0 | 3.28 |
| anthropic claude-opus-5-5 | strict | 1.3.0 | 3/3 | 3/3 | 0 | 1.66 |
| anthropic claude-opus-5-5 | open | 1.3.0 | 1/3 | 3/3 | 0 | 1.61 |

## Arm 4: Dosing Ranges

The individualize-dose Tool on each source paper's worked examples and dosing statements, written as patients: an exposure against the paper's within a named tolerance, a dose in, below or above the Dosing Range as the paper says, or a Dosing Range against the doses the paper's numbers imply. Where pk-harness should differ from the paper for a stated reason (a figure that is not at steady state, say), the check agrees only while it differs. Run with `pnpm benchmark:dosing`; details in [dosing/results/summary.md](dosing/results/summary.md) and [dosing/README.md](dosing/README.md).

### 2026-12-09 19:47 UTC: linux 6.18.44-fc-v1422 x64

Cases version 1.0.0; library 6a1296133b5d. Intel(R) Xeon(R) Processor @ 2.30GHz, 4 CPUs, 16 GiB. pk-harness 0.1.0 (c675dcaeafd7), individualize-dose 0.2.0, R 4.6.2, pkharness 0.15.1, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.2.1, rxode2 5.1.8, Node v22.23.5.

| Case | Published Model | Checks agree | Explained differences |
|---|---|---|---|
| buelga-typical-patient | vancomycin, buelga-2005 | 4/4 | 0 |
| purwonugroho-crcl-60 | vancomycin, purwonugroho-2012 | 1/1 | 1 |
| purwonugroho-crcl-80 | vancomycin, purwonugroho-2012 | 1/1 | 0 |
| purwonugroho-crcl-100 | vancomycin, purwonugroho-2012 | 1/1 | 0 |
| rosario-crcl-105 | gentamicin, rosario-1998 | 3/3 | 1 |
| rosario-crcl-25 | gentamicin, rosario-1998 | 3/3 | 1 |
| matthews-standard-patient | gentamicin, matthews-2004 | 1/1 | 0 |

## Response time

Wall-clock seconds of one NCA through core's Tool runner, from the call to the recorded Run: cold (R starts inside the call, as `pkh nca` does), background (a chat's first call, R started in the background) and warm (R already running), judged by the median against the target for a typical study (D25). Run with `pnpm benchmark:response-time`; details in [response-time/results/summary.md](response-time/results/summary.md) and [response-time/README.md](response-time/README.md).

### 2026-12-09 19:48 UTC: linux 6.18.44-fc-v1422 x64

Intel(R) Xeon(R) Processor @ 2.30GHz, 4 CPUs, 16 GiB. pk-harness 0.1.0 (48a3ca2e798a), nca Tool 0.6.0, R 4.6.2, pkharness 0.15.1, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.2.1, rxode2 5.1.8, Node v22.23.5.

| Dataset | Subjects | Mode | Samples | Median (s) | Within 3 s |
|---|---|---|---|---|---|
| theophylline | 12 | cold | 10 | 0.88 | yes |
| theophylline | 12 | background | 10 | 0.46 | yes |
| theophylline | 12 | warm | 10 | 0.31 | yes |
| simulated-oral | 500 | cold | 10 | 9.01 | no |
| simulated-oral | 500 | background | 10 | 8.53 | no |
| simulated-oral | 500 | warm | 10 | 7.40 | no |
