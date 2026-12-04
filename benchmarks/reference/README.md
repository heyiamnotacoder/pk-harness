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

NonCompart ships no WinNonlin results at steady state. Steady-state NCA is validated against closed forms and against hand sums on the small fixtures of NonCompart's `tests/Test-SS.R` (see `packages/core/tests/nca-steady-state.test.ts`).
