# Reference results

Results computed by other software, used as expected values in validation tests. Each file names its source; regenerate a file with the script beside it rather than editing it by hand.

## Phoenix WinNonlin NCA (validation arm 1)

`winnonlin-*.csv` are Phoenix WinNonlin 6.4 non-compartmental analysis results, as published with the NonCompart R package: Kim, Han, Cho, Yoon and Bae, "Development of R packages: 'NonCompart' and 'ncar' for noncompartmental analysis (NCA)", *Transl Clin Pharmacol* 26(1):10–15, 2018 ([doi:10.12793/tcp.2018.26.1.10](https://doi.org/10.12793/tcp.2018.26.1.10)). The tables ship in NonCompart's source on CRAN (version 0.8.5, `inst/OQ/Final_Parameters_Pivoted_*.csv`, GPL-3). `extract-winnonlin.R` copies the values unchanged and keeps only the columns pk-harness compares; WinNonlin's column names are kept.

| File | Data | Route | AUC method | Dose |
|---|---|---|---|---|
| `winnonlin-theophylline-linear.csv` | R's `datasets::Theoph` (`../datasets/theophylline.csv`) | Extravascular | Linear trapezoidal | 320 mg for every subject |
| `winnonlin-theophylline-log.csv` | same | Extravascular | Linear-up/log-down | 320 mg for every subject |
| `winnonlin-indomethacin-linear.csv` | R's `datasets::Indometh` (`../datasets/indomethacin.csv`) | IV bolus | Linear trapezoidal | 25 mg |
| `winnonlin-indomethacin-log.csv` | same | IV bolus | Linear-up/log-down | 25 mg |
| `winnonlin-indomethacin-infusion-linear.csv` | same, analysed as a 0.25 h infusion | IV infusion | Linear trapezoidal | 25 mg |
| `winnonlin-indomethacin-infusion-log.csv` | same, analysed as a 0.25 h infusion | IV infusion | Linear-up/log-down | 25 mg |

Units: time h, concentration mg/L, dose mg; so AUC h·mg/L, λz 1/h, CL L/h, Vz L. Clearance and volume depend on the dose. WinNonlin used 320 mg for every theophylline subject, while `theophylline.csv` gives each subject the dose actually given (mg/kg × weight), so the tests rescale pk-harness's CL/F and Vz/F to 320 mg before comparing them with WinNonlin's Cl_F_obs and Vz_F_obs.

The λz rules differ in one documented way: WinNonlin may use Cmax in the terminal fit after an IV bolus, while PKNCA excludes it by default (`allow.tmax.in.half.life`). pk-harness allows it for IV bolus only, which reproduces WinNonlin's choice of points on every subject here, including after the infusion, where WinNonlin also leaves Cmax out.

## NonCompart's analytic BLQ reference (validation arm 1)

`noncompart-blq-extravascular-linear.csv` is the closed-form reference for NonCompart 0.8.5's BLQ fixture (`inst/OQ/Reference_Analytic_BLQ_Extravascular_Linear.csv`, from the fixture `.oqFixtureBLQ` in `R/OQNCA.R`, GPL-3): one subject, 100 mg extravascular, linear trapezoidal, with a lag-phase zero, a BLQ sample embedded in the terminal phase and trailing BLQ samples, its terminal phase exactly mono-exponential. `extract-noncompart-analytic.R` copies the values unchanged and keeps only the columns pk-harness compares. NonCompart counts the embedded BLQ sample as 0, which is pk-harness's `all-zero` BLQ rule; the other rules are checked against hand sums on the same fixture (`packages/core/tests/nca-blq.test.ts`).

NonCompart ships no WinNonlin results at steady state. Steady-state NCA is validated against closed forms and against hand sums on the small fixtures of NonCompart's `tests/Test-SS.R` (see `packages/core/tests/nca-steady-state.test.ts`).

## NONMEM phenobarbital fit (validation arm 2)

`nonmem-pheno_real.mod` and `nonmem-pheno_real.ext` are NONMEM 7.4.2's control stream and estimates file for the PHENOBARB SIMPLE MODEL fitted with FOCE with interaction to the phenobarbital data (`../datasets/phenobarbital.csv`; Grasela and Donn, *Dev Pharmacol Ther* 8:374–383, 1985), copied unchanged from Pharmpy's test data (https://github.com/pharmpy/pharmpy, commit `aa83c55464b8ba15bfd22c06199f9807668ee2e2`, `tests/testdata/nonmem/pheno_real.mod` and `pheno_real.ext`, LGPL-3.0). In the `.ext` file, iteration −1000000000 holds the final estimates and objective function and −1000000001 their standard errors; `../poppk/cases.json` quotes them, and `packages/benchmark/tests/poppk.test.ts` checks that it quotes them exactly.
