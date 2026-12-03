# Benchmark datasets

Public datasets used by the validation arms and by the test suite. Each file names its source and how it was derived; regenerate a derived file with the script beside it rather than editing it by hand.

| File | Source | Layout and units |
|---|---|---|
| `theophylline.csv` | R's `datasets::Theoph`: Boeckmann, Sheiner and Beal, *NONMEM Users Guide Part V* (1994). 12 subjects, single oral dose. Derived by `make-theophylline.R`. | NONMEM-style: ID, TIME (h), DV (mg/L), AMT (mg, = mg/kg dose × weight), EVID, MDV, CMT, WT (kg). |

## Reference values

The milestone 1 tracer bullet checks Cmax, Tmax and AUClast for `theophylline.csv` (`packages/core/tests/tracer.test.ts`). Cmax and Tmax are read off the data. AUClast (linear trapezoidal rule, time 0 to the last measurable concentration) was computed independently of PKNCA with:

```sh
awk -F, 'NR>1 && $5==0 { if ($1!=id) { if (id) printf "%d %.5f\n", id, auc; id=$1; auc=0; pt=$2; pc=$3 } else { auc += ($2-pt)*($3+pc)/2; pt=$2; pc=$3 } } END { printf "%d %.5f\n", id, auc }' theophylline.csv
```
