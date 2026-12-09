# NCA validation (validation arm 1)

Checks that the `nca` Tool's per-subject results agree with Phoenix WinNonlin's published results on public Datasets and with NonCompart's closed-form BLQ reference (ROADMAP, Publication, arm 1; V1-2, issue #114). The same comparisons guard the Tool in core's tests (`packages/core/tests/nca.test.ts` and `nca-blq.test.ts`); this benchmark records the numbers, subject by subject, with the versions and machine they came from.

## How to run

With R and the pinned R packages installed (`pkh doctor`), from the repository root:

```sh
pnpm benchmark:nca                            # every case, a few seconds
pnpm benchmark:nca --cases theophylline-log   # some cases
```

Each run adds `results/<start>-<platform>-<arch>.json` (every subject's comparisons, the case file's version, sources and tolerance, the pk-harness, nca Tool, R and R package versions, the commit, and the machine) and rewrites `results/summary.md` from it. The command exits 1 when an NCA fails, a case compares nothing, or a value is outside the tolerance. `--cases` needs `--out`, so the newest file in `results/` is always a run of every case. `packages/benchmark/tests/nca.test.ts` runs every case in `pnpm check`.

## The cases

`cases.json` lists each case: a Dataset with its import options, the `nca` input it is analysed with, and its reference table with its source and the dose the reference computed CL and Vz for. Change a case, a reference or the tolerance only with a new version of the file.

| Case | Dataset | Analysis | Compared with |
|---|---|---|---|
| `theophylline-linear`, `theophylline-log` | Theophylline, 12 subjects, oral (`../datasets/theophylline.csv`) | Extravascular; linear, or linear-up/log-down | WinNonlin 6.4 (`../reference/winnonlin-theophylline-*.csv`); WinNonlin used 320 mg for every subject, so CL/F and Vz/F are rescaled to it |
| `indomethacin-iv-bolus-linear`, `-log` | Indomethacin, 6 subjects, 25 mg IV (`../datasets/indomethacin.csv`) | IV bolus; linear, or linear-up/log-down | WinNonlin 6.4 (`../reference/winnonlin-indomethacin-*.csv`) |
| `indomethacin-iv-infusion-linear`, `-log` | the same | IV infusion of 0.25 h; linear, or linear-up/log-down | WinNonlin 6.4 (`../reference/winnonlin-indomethacin-infusion-*.csv`) |
| `blq-all-zero` | NonCompart's BLQ fixture, one subject, 100 mg oral (`../datasets/blq-extravascular.csv`) | Extravascular, linear, BLQ rule `all-zero` | NonCompart's closed form (`../reference/noncompart-blq-extravascular-linear.csv`) |

These are every published single-dose reference `../reference/README.md` lists: NonCompart, the source of the WinNonlin tables, ships none at steady state, so steady-state NCA is validated against closed forms and hand sums in core's tests only. None of these Datasets but the last has BLQ records, so only it names a BLQ rule. Per subject, Cmax, Tmax and the points λz was fitted on (their number and first and last times) must be equal; adjusted R², λz, half-life, AUClast, AUCinf, AUC %extrapolated, CL and Vz must be within one part in a million.

## Results

See `results/summary.md` for the numbers of the latest run, and `../VALIDATION.md` for it beside the other arms.
