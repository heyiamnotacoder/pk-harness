# Benchmark datasets

Public datasets used by the validation arms and by the test suite. Each file names its source and how it was derived; regenerate a derived file with the script beside it rather than editing it by hand.

| File | Source | Layout and units |
|---|---|---|
| `theophylline.csv` | R's `datasets::Theoph`: Boeckmann, Sheiner and Beal, *NONMEM Users Guide Part V* (1994). 12 subjects, single oral dose. Derived by `make-theophylline.R`. | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg, = mg/kg dose × weight), EVID, MDV, CMT, WT (kg). |
| `one-compartment-oral.csv` | Simulated by `make-one-compartment-oral.R`: one subject, one-compartment model with first-order absorption (ka 3/h, k 0.1/h, V/F 10 L), 100 mg, 15 samples to 48 h; M1-3's analytical case. | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg), EVID, MDV. |
| `blq-extravascular.csv` | NonCompart 0.8.5's analytic BLQ fixture (`../reference/README.md`), written by `make-blq-extravascular.R`: one subject, 100 mg extravascular, BLQ samples written `<1` (LLOQ 1 mg/L). | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg), EVID, MDV. |
| `indomethacin.csv` | R's `datasets::Indometh`: Kwan, Breault, Umbenhauer, McMahon and Duggan, *J Pharmacokinet Biopharm* 4:255–280 (1976). 6 subjects, single IV bolus. Derived by `make-indomethacin.R`, with the 25 mg dose of the WinNonlin reference run (`../reference/README.md`). | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg), EVID, MDV, CMT. |
| `simulated-oral.csv` | Simulated by `make-simulated-oral.R` (fixed seed) for the response-time benchmark (`../response-time/`): 500 subjects, single 320 mg oral dose, 13 samples each over 36 h, one-compartment model with first-order absorption, between-subject variability and 10 % proportional error. Not a reference dataset: no expected NCA values. | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg), EVID, MDV, CMT, WT (kg). |
| `simulated-weight.csv` | Simulated by `make-simulated-weight.R` (fixed seed) for the Model-building tasks of the Agent reliability benchmark (`../agent/`): 40 subjects, single 500 mg oral dose, 9 samples each over 24 h, one-compartment model with first-order absorption, CL 4 L/h × (WT/70)^0.75 and V 40 L with between-subject variability, ka 1 /h, and 10 % proportional error. The Model it was simulated from is the expert's final Model of its task. | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg), EVID, MDV, CMT, WT (kg). |

## Reference values

The full NCA (`packages/core/tests/nca.test.ts`) is checked against exact analytical answers on simulated one-compartment data and against Phoenix WinNonlin's published results on both datasets above (`../reference/README.md`).

The milestone 1 tracer bullet checks Cmax, Tmax and AUClast for `theophylline.csv` (`packages/core/tests/tracer.test.ts`). Cmax and Tmax are read off the data. AUClast (linear trapezoidal rule, time 0 to the last measurable concentration) was computed independently of PKNCA with:

```sh
awk -F, 'NR>1 && $5==0 { if ($1!=id) { if (id) printf "%d %.5f\n", id, auc; id=$1; auc=0; pt=$2; pc=$3 } else { auc += ($2-pt)*($3+pc)/2; pt=$2; pc=$3 } } END { printf "%d %.5f\n", id, auc }' theophylline.csv
```
