# Population PK validation (validation arm 2)

Checks that Population PK estimates from the `fit-model` Tool agree with published reference results on public Datasets and with the true values of a simulated one (ROADMAP, Publication, arm 2; milestone 3 spec, issue #54, story 25; M3-7, issue #61).

## How to run

With R, the pinned R packages and Model fitting's packages installed (`pkh doctor`), from the repository root:

```sh
pnpm benchmark:poppk                                   # every case, about 30 s
pnpm benchmark:poppk --cases phenobarbital-focei       # some cases
```

Each run adds `results/<start>-<platform>-<arch>.json` (every case's fit and comparisons, the case file's version, sources and tolerances, the pk-harness, fit-model, R and R package versions, the commit, and the machine) and rewrites `results/summary.md` from it. The command exits 1 when a fit fails or a value is outside its tolerance. The same run is part of `pnpm check` (`packages/benchmark/tests/poppk.test.ts`), since every case together takes under a minute, so CI fails when a change moves an estimate outside its tolerance.

## The cases

`cases.json` lists each case: a Dataset with its import options, the `fit-model` input it is fitted with, and its reference values. Each reference value names its source and a tolerance; each tolerance is defined once, with its reason. Change a reference value or a tolerance only with a new version of the file, and never widen a tolerance without saying why in its reason (PLAN.md).

| Case | Dataset | Model | Estimation | Compared with |
|---|---|---|---|---|
| `theophylline-focei` | Theophylline, 12 subjects, oral (`../datasets/theophylline-saemix.csv`) | One compartment, first-order absorption, exp(θ·WT) on CL, variability on KA, V and CL, additive error | FOCEi | saemix's published estimates, SEs and −2LL (Comets et al. 2017, section 4.2) |
| `theophylline-saem` | the same | the same | SAEM, seed 1 | the same, without −2LL |
| `phenobarbital-focei` | Phenobarbital in 59 neonates, repeated IV boluses, sparse (`../datasets/phenobarbital.csv`) | One compartment, CL and V proportional to weight, V × (1 + θ) when the Apgar score is below 5, proportional error (NONMEM's PHENOBARB SIMPLE MODEL) | FOCEi from NONMEM's initial values | NONMEM 7.4.2 FOCE-I estimates, SEs and OFV (`../reference/nonmem-pheno_real.ext`) |
| `simulated-two-compartment-focei` | Simulated, 120 subjects at four dose levels (`../datasets/simulated-two-compartment.csv`) | Two compartments, first-order absorption, (WT/70)^θ on CL, variability on CL, V and KA, proportional error | FOCEi, initial values derived by fit-model | The true values it was simulated with |

How the references were chosen:

- **Theophylline** is the classic public Population PK dataset. saemix's paper prints its whole fit (estimates with SEs, variances, −2LL), the article is CC BY 3.0, and its Model is one fit-model can state exactly. The paper fitted the data with the time-0 observations removed and doses in mg, so `theophylline-saemix.csv` is that data rather than `theophylline.csv`. saemix's weight effect is uncentred, exp(β·WT), which the Specification states as an exponential effect with reference 0. The data barely determine it (published RSE 108%), so CL and β can trade along a ridge; the published-SE tolerance allows that, where a relative tolerance would not.
- **Phenobarbital** (Grasela and Donn 1985) is NONMEM's classic example, and NONMEM is the field's reference program. Its NONMEM 7.4.2 output is published with Pharmpy's test data (LGPL-3.0), copied unchanged to `../reference/` with the control stream, and `nlme::Phenobarb`, which ships with R, holds the same records. The Specification states NONMEM's Model exactly: weight as a power effect with exponent fixed at 1 and reference 1 kg, and the Apgar indicator as a categorical effect, whose exp(θ) is NONMEM's 1 + θ. Same Model, data and method, so the tolerances are tight.
- **Simulated**: true values known exactly, from `../datasets/make-simulated-two-compartment.R`, after the design of Schoemaker et al. 2019 (who compared nlmixr with NONMEM and Monolix on such Datasets), with a weight effect added. It covers two compartments, a power covariate estimated, and initial values fit-model derives itself.
- **Warfarin**, suggested by the issue, is not a case: the warfarin PK estimates published with Monolix's tutorial come from a data file that is not openly licensed and could not be matched with the public copies (`nlmixr2data::warfarin`, `Rsmlx`'s `warfarin_data.csv`), on which nlmixr2's fits of the tutorial's Models land 6 to 52 −2LL units from Monolix's values and up to 40% apart on residual error, so the comparison would test the data files rather than fit-model.

What validation found: in the first run, SAEM fitted the theophylline Model far from saemix's estimates (−2LL above 1,400 instead of about 343). fit-model wrote covariate effects as factors outside the exponential, `cl <- exp(tcl + eta.cl) * exp(beta * WT)`, which nlmixr2's SAEM cannot mu-reference. pkharness 0.11.0 writes power, exponential and categorical effects as terms inside it, `exp(tcl + beta * WT + eta.cl)`, the same Model, and back-transforms typical values in R rather than reading nlmixr2's table, which leaves a mu-referenced θ with covariates on the log scale (fit-model 0.3.0). The cases' FOCEi estimates did not change. FOCEi does take a different path to the same Model's estimates, so a fit can end elsewhere: in the covariate search's test, a null effect's fit now ends just above its parent's objective function from the default initial value (issue #90).

## Results

See `results/summary.md` for the numbers of the latest run. On 2026-12-07 (a 4-CPU Linux cloud container, R 4.6.2, nlmixr2est 7.2.1) every value of every case was within its tolerance:

- **Phenobarbital**: fit-model agrees with NONMEM to within 1.4% on every parameter (under 0.05% on CL and V) and to 0.002 on the objective function.
- **Theophylline**: FOCEi and SAEM both agree with saemix to within 0.15 of the published standard error on every parameter, and FOCEi's −2LL is 0.1 from saemix's.
- **Simulated**: every typical value, the weight exponent and the residual error lie within 2.3 of their own standard errors of the truth, and the variances within 22%.
