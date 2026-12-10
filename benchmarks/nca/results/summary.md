# NCA validation (validation arm 1)

Written by `pnpm benchmark:nca` from the newest results file in this folder; do not edit by hand. Each case imports a public or simulated Dataset and runs the nca Tool through core's Tool runner as the reference program analysed it, then compares every subject's results with the reference's: Cmax, Tmax and the points λz was fitted on must be equal, every computed parameter within the relative tolerance. CL and Vz are rescaled to the dose the reference used. A subject the Tool reports that the reference does not list fails as Subject. In each case's NCA summary, “flagged” counts subjects whose λz fit misses one of PKNCA's fit criteria (adjusted R², the fit's span in half-lives, the share of AUCinf extrapolated); flags are reported with the results, not compared. The cases are `../cases.json`; `../README.md` says how they were chosen.

## 2026-12-09 19:47 UTC: linux 6.18.44-fc-v1422 x64

Cases version 1.0.0. Intel(R) Xeon(R) Processor @ 2.30GHz, 4 CPUs, 16 GiB. pk-harness 0.1.0 (dfd164d03e52), nca 0.6.0, R 4.6.2, pkharness 0.15.1, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.2.1, rxode2 5.1.8, Node v22.23.5.

Every value of every subject is equal to the reference's or within 1e−6 of it.

### Every case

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

### theophylline-linear

Theophylline (R's datasets::Theoph), 12 subjects, single oral dose, linear trapezoidal AUC: WinNonlin's extravascular analysis. Dataset `benchmarks/datasets/theophylline.csv`; reference `benchmarks/reference/winnonlin-theophylline-linear.csv` (winnonlin).

Single-dose NCA (extravascular, linear) for 12 subjects, 3 flagged; 12 subjects compared; 1.1 s.

| Parameter | Compared | Subjects within | Largest relative difference |
|---|---|---|---|
| Cmax | equal | 12/12 | 0 |
| Tmax | equal | 12/12 | 0 |
| λz points | equal | 12/12 | 0 |
| λz first time | equal | 12/12 | 0 |
| λz last time | equal | 12/12 | 0 |
| Adjusted R² | relative | 12/12 | 4.8e-10 |
| λz | relative | 12/12 | 4.7e-9 |
| Half-life | relative | 12/12 | 7.7e-11 |
| AUClast | relative | 12/12 | 0 |
| AUCinf | relative | 12/12 | 4.3e-10 |
| AUC %extrapolated | relative | 12/12 | 3.5e-10 |
| CL | relative | 12/12 | 2.1e-10 |
| Vz | relative | 12/12 | 1.8e-10 |

### theophylline-log

Theophylline (R's datasets::Theoph), 12 subjects, single oral dose, linear-up/log-down AUC: WinNonlin's extravascular analysis. Dataset `benchmarks/datasets/theophylline.csv`; reference `benchmarks/reference/winnonlin-theophylline-log.csv` (winnonlin).

Single-dose NCA (extravascular, linear-up-log-down) for 12 subjects, 3 flagged; 12 subjects compared; 0.4 s.

| Parameter | Compared | Subjects within | Largest relative difference |
|---|---|---|---|
| Cmax | equal | 12/12 | 0 |
| Tmax | equal | 12/12 | 0 |
| λz points | equal | 12/12 | 0 |
| λz first time | equal | 12/12 | 0 |
| λz last time | equal | 12/12 | 0 |
| Adjusted R² | relative | 12/12 | 4.8e-10 |
| λz | relative | 12/12 | 4.7e-9 |
| Half-life | relative | 12/12 | 7.7e-11 |
| AUClast | relative | 12/12 | 4.0e-10 |
| AUCinf | relative | 12/12 | 3.3e-10 |
| AUC %extrapolated | relative | 12/12 | 3.8e-10 |
| CL | relative | 12/12 | 2.8e-10 |
| Vz | relative | 12/12 | 1.9e-10 |

### indomethacin-iv-bolus-linear

Indomethacin (R's datasets::Indometh), 6 subjects, 25 mg IV bolus, linear trapezoidal AUC: WinNonlin's IV bolus analysis. Dataset `benchmarks/datasets/indomethacin.csv`; reference `benchmarks/reference/winnonlin-indomethacin-linear.csv` (winnonlin).

Single-dose NCA (iv-bolus, linear) for 6 subjects, 5 flagged; 6 subjects compared; 0.3 s.

| Parameter | Compared | Subjects within | Largest relative difference |
|---|---|---|---|
| Cmax | equal | 6/6 | 0 |
| Tmax | equal | 6/6 | 0 |
| λz points | equal | 6/6 | 0 |
| λz first time | equal | 6/6 | 0 |
| λz last time | equal | 6/6 | 0 |
| Adjusted R² | relative | 6/6 | 1.6e-14 |
| λz | relative | 6/6 | 0 |
| Half-life | relative | 6/6 | 6.1e-15 |
| AUClast | relative | 6/6 | 0 |
| AUCinf | relative | 6/6 | 0 |
| AUC %extrapolated | relative | 6/6 | 2.4e-15 |
| CL | relative | 6/6 | 0 |
| Vz | relative | 6/6 | 6.4e-15 |

### indomethacin-iv-bolus-log

Indomethacin (R's datasets::Indometh), 6 subjects, 25 mg IV bolus, linear-up/log-down AUC: WinNonlin's IV bolus analysis. Dataset `benchmarks/datasets/indomethacin.csv`; reference `benchmarks/reference/winnonlin-indomethacin-log.csv` (winnonlin).

Single-dose NCA (iv-bolus, linear-up-log-down) for 6 subjects, 5 flagged; 6 subjects compared; 0.3 s.

| Parameter | Compared | Subjects within | Largest relative difference |
|---|---|---|---|
| Cmax | equal | 6/6 | 0 |
| Tmax | equal | 6/6 | 0 |
| λz points | equal | 6/6 | 0 |
| λz first time | equal | 6/6 | 0 |
| λz last time | equal | 6/6 | 0 |
| Adjusted R² | relative | 6/6 | 1.6e-14 |
| λz | relative | 6/6 | 0 |
| Half-life | relative | 6/6 | 6.1e-15 |
| AUClast | relative | 6/6 | 0 |
| AUCinf | relative | 6/6 | 2.9e-15 |
| AUC %extrapolated | relative | 6/6 | 3.9e-15 |
| CL | relative | 6/6 | 1.6e-15 |
| Vz | relative | 6/6 | 0 |

### indomethacin-iv-infusion-linear

The same indomethacin data analysed as a 15-minute infusion, linear trapezoidal AUC, as NonCompart's validation did in WinNonlin. Dataset `benchmarks/datasets/indomethacin.csv`; reference `benchmarks/reference/winnonlin-indomethacin-infusion-linear.csv` (winnonlin).

Single-dose NCA (iv-infusion over 0.25 h, linear) for 6 subjects, 5 flagged; 6 subjects compared; 0.2 s.

| Parameter | Compared | Subjects within | Largest relative difference |
|---|---|---|---|
| Cmax | equal | 6/6 | 0 |
| Tmax | equal | 6/6 | 0 |
| λz points | equal | 6/6 | 0 |
| λz first time | equal | 6/6 | 0 |
| λz last time | equal | 6/6 | 0 |
| Adjusted R² | relative | 6/6 | 1.6e-14 |
| λz | relative | 6/6 | 0 |
| Half-life | relative | 6/6 | 6.2e-15 |
| AUClast | relative | 6/6 | 0 |
| AUCinf | relative | 6/6 | 0 |
| AUC %extrapolated | relative | 6/6 | 1.6e-15 |
| CL | relative | 6/6 | 1.1e-16 |
| Vz | relative | 6/6 | 2.0e-15 |

### indomethacin-iv-infusion-log

The same indomethacin data analysed as a 15-minute infusion, linear-up/log-down AUC, as NonCompart's validation did in WinNonlin. Dataset `benchmarks/datasets/indomethacin.csv`; reference `benchmarks/reference/winnonlin-indomethacin-infusion-log.csv` (winnonlin).

Single-dose NCA (iv-infusion over 0.25 h, linear-up-log-down) for 6 subjects, 5 flagged; 6 subjects compared; 0.2 s.

| Parameter | Compared | Subjects within | Largest relative difference |
|---|---|---|---|
| Cmax | equal | 6/6 | 0 |
| Tmax | equal | 6/6 | 0 |
| λz points | equal | 6/6 | 0 |
| λz first time | equal | 6/6 | 0 |
| λz last time | equal | 6/6 | 0 |
| Adjusted R² | relative | 6/6 | 1.6e-14 |
| λz | relative | 6/6 | 0 |
| Half-life | relative | 6/6 | 6.2e-15 |
| AUClast | relative | 6/6 | 0 |
| AUCinf | relative | 6/6 | 4.7e-15 |
| AUC %extrapolated | relative | 6/6 | 3.3e-15 |
| CL | relative | 6/6 | 1.1e-16 |
| Vz | relative | 6/6 | 2.3e-15 |

### blq-all-zero

NonCompart's analytic BLQ fixture: one subject, 100 mg extravascular, a BLQ sample at the dose time, one embedded in the terminal phase and two trailing, linear trapezoidal AUC, every BLQ sample counted as 0 (NonCompart's handling, pk-harness's all-zero rule). Dataset `benchmarks/datasets/blq-extravascular.csv`; reference `benchmarks/reference/noncompart-blq-extravascular-linear.csv` (noncompart-analytic).

Single-dose NCA (extravascular, linear, BLQ all-zero) for 1 subjects, 0 flagged; 1 subjects compared; 0.1 s.

| Parameter | Compared | Subjects within | Largest relative difference |
|---|---|---|---|
| Cmax | equal | 1/1 | 0 |
| Tmax | equal | 1/1 | 0 |
| λz points | equal | 1/1 | 0 |
| λz first time | equal | 1/1 | 0 |
| λz last time | equal | 1/1 | 0 |
| Adjusted R² | relative | 1/1 | 0 |
| λz | relative | 1/1 | 0 |
| Half-life | relative | 1/1 | 1.3e-15 |
| AUClast | relative | 1/1 | 0 |
| AUCinf | relative | 1/1 | 0 |
| AUC %extrapolated | relative | 1/1 | 0 |
| CL | relative | 1/1 | 0 |
| Vz | relative | 1/1 | 0 |

## Sources

- **winnonlin**: Phoenix WinNonlin 6.4 NCA results published with the NonCompart R package: Kim H, Han S, Cho YS, Yoon SK, Bae KS. Development of R packages: 'NonCompart' and 'ncar' for noncompartmental analysis (NCA). Transl Clin Pharmacol 26(1):10-15, 2018. doi:10.12793/tcp.2018.26.1.10. NonCompart 0.8.5 on CRAN, inst/OQ/Final_Parameters_Pivoted_*.csv (GPL-3), copied unchanged to ../reference/winnonlin-*.csv by ../reference/extract-winnonlin.R.
- **noncompart-analytic**: NonCompart 0.8.5's closed-form reference for its BLQ fixture (.oqFixtureBLQ in R/OQNCA.R), whose terminal phase is exactly 16 * 2^(-t/8). inst/OQ/Reference_Analytic_BLQ_Extravascular_Linear.csv (GPL-3), copied unchanged to ../reference/noncompart-blq-extravascular-linear.csv by ../reference/extract-noncompart-analytic.R.

## Tolerance

Relative 1e−6: WinNonlin's tables print about ten significant digits, and the analytic reference is exact, so a correct calculation agrees to rounding; one part in a million is far below any difference that matters for a PK parameter and far above double-precision and print rounding. Cmax, Tmax and the points λz is fitted on are compared for equality: they are chosen, not computed.
