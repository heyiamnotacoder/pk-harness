# Benchmark datasets

Public datasets used by the validation arms and by the test suite. Each file names its source and how it was derived; regenerate a derived file with the script beside it rather than editing it by hand.

| File | Source | Layout and units |
|---|---|---|
| `theophylline.csv` | R's `datasets::Theoph`: Boeckmann, Sheiner and Beal, *NONMEM Users Guide Part V* (1994). 12 subjects, single oral dose. Derived by `make-theophylline.R`. | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg, = mg/kg dose × weight), EVID, MDV, CMT, WT (kg). |
| `one-compartment-oral.csv` | Simulated by `make-one-compartment-oral.R`: one subject, one-compartment model with first-order absorption (ka 3/h, k 0.1/h, V/F 10 L), 100 mg, 15 samples to 48 h; M1-3's analytical case. | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg), EVID, MDV. |
| `blq-extravascular.csv` | NonCompart 0.8.5's analytic BLQ fixture (`../reference/README.md`), written by `make-blq-extravascular.R`: one subject, 100 mg extravascular, BLQ samples written `<1` (LLOQ 1 mg/L). | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg), EVID, MDV. |
| `indomethacin.csv` | R's `datasets::Indometh`: Kwan, Breault, Umbenhauer, McMahon and Duggan, *J Pharmacokinet Biopharm* 4:255–280 (1976). 6 subjects, single IV bolus. Derived by `make-indomethacin.R`, with the 25 mg dose of the WinNonlin reference run (`../reference/README.md`). | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg), EVID, MDV, CMT. |
| `simulated-oral.csv` | Simulated by `make-simulated-oral.R` (fixed seed) for the response-time benchmark (`../response-time/`): 500 subjects, single 320 mg oral dose, 13 samples each over 36 h, one-compartment model with first-order absorption, between-subject variability and 10 % proportional error. Not a reference dataset: no expected NCA values. | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg), EVID, MDV, CMT, WT (kg). |
| `theophylline-saemix.csv` | The theophylline data as the saemix paper fitted it (Comets, Lavenu and Lavielle, *J Stat Softw* 80(3), 2017, section 4.2): R's `datasets::Theoph` without the observations at time 0, each dose in mg unrounded (the paper's `theo.saemix`). Derived by `make-theophylline-saemix.R`. Validation arm 2's reference (`../poppk/`). | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg), EVID, MDV, CMT, WT (kg). |
| `phenobarbital.csv` | R's `nlme::Phenobarb`: Grasela and Donn, *Dev Pharmacol Ther* 8:374–383 (1985). 59 neonates, repeated IV doses, 155 concentrations; the same records as NONMEM's `pheno.dta`. Derived by `make-phenobarbital.R`, which adds LOWAPGR (Apgar score below 5). Validation arm 2's reference (`../poppk/`). | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg), EVID, MDV, CMT, WT (kg), APGR, LOWAPGR. |
| `simulated-two-compartment.csv` | Simulated by `make-simulated-two-compartment.R` (rxode2, fixed seed) for validation arm 2 (`../poppk/`): 120 subjects at 10, 30, 60 and 120 mg, one oral dose, 19 samples over 72 h; two compartments, first-order absorption, CL 4 L/h × (WT/70)^0.75, VC 70 L, Q 4 L/h, VP 40 L, KA 1/h, 30% CV on CL, VC and KA, 20% proportional error. The true values are its reference. | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg), EVID, MDV, CMT, WT (kg). |

## Reference values

The full NCA (`packages/core/tests/nca.test.ts`) is checked against exact analytical answers on simulated one-compartment data and against Phoenix WinNonlin's published results on both datasets above (`../reference/README.md`).

The milestone 1 tracer bullet checks Cmax, Tmax and AUClast for `theophylline.csv` (`packages/core/tests/tracer.test.ts`). Cmax and Tmax are read off the data. AUClast (linear trapezoidal rule, time 0 to the last measurable concentration) was computed independently of PKNCA with:

```sh
awk -F, 'NR>1 && $5==0 { if ($1!=id) { if (id) printf "%d %.5f\n", id, auc; id=$1; auc=0; pt=$2; pc=$3 } else { auc += ($2-pt)*($3+pc)/2; pt=$2; pc=$3 } } END { printf "%d %.5f\n", id, auc }' theophylline.csv
```
