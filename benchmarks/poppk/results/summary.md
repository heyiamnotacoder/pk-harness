# Population PK validation (validation arm 2)

Written by `pnpm benchmark:poppk` from the newest results file in this folder; do not edit by hand. Each case imports a public or simulated Dataset and fits it with the fit-model Tool through core's Tool runner, then compares the estimates with reference values, each citing its source and judged by a named tolerance (listed with its reason at the end). The cases are `../cases.json`; `../README.md` says how they were chosen.

## 2026-12-09 19:34 UTC: linux 6.18.44-fc-v1422 x64

Cases version 1.0.0. Intel(R) Xeon(R) Processor @ 2.30GHz, 4 CPUs, 16 GiB. pk-harness 0.1.0 (0d86e9ea4543-dirty), fit-model 0.3.0, R 4.6.2, pkharness 0.15.1, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.2.1, rxode2 5.1.8, Node v22.23.5.

Every value is within its tolerance.

### theophylline-focei

Theophylline, one compartment with first-order absorption, exponential weight effect on CL, additive error: fit-model with FOCEi against saemix's published SAEM estimates. Dataset `benchmarks/datasets/theophylline-saemix.csv`.

FOCEi; 12 subjects, 120 observations; 3.8 s; covariance step succeeded.

| Quantity | Reference | Source | pk-harness | Difference | Tolerance | Within |
|---|---|---|---|---|---|---|
| KA (1/h) | 1.579 (SE 0.2947) | saemix-2017 | 1.588 | 0.03 published SE | published-se: 1 published SE | yes |
| VC (L) | 31.66 (SE 1.432) | saemix-2017 | 31.79 | 0.09 published SE | published-se: 1 published SE | yes |
| CL (L/h) | 1.552 (SE 0.9683) | saemix-2017 | 1.671 | 0.12 published SE | published-se: 1 published SE | yes |
| WT on CL | 0.0082 (SE 0.0089) | saemix-2017 | 0.007183 | 0.11 published SE | published-se: 1 published SE | yes |
| additive error SD (mg/L) | 0.7429 (SE 0.0569) | saemix-2017 | 0.7377 | 0.09 published SE | published-se: 1 published SE | yes |
| ω² of KA | 0.368 (SE 0.1668) | saemix-2017 | 0.3822 | 0.08 published SE | published-se: 1 published SE | yes |
| ω² of VC | 0.017 (SE 0.0096) | saemix-2017 | 0.01679 | 0.02 published SE | published-se: 1 published SE | yes |
| ω² of CL | 0.065 (SE 0.0324) | saemix-2017 | 0.06736 | 0.07 published SE | published-se: 1 published SE | yes |
| −2 log-likelihood | 343.4 | saemix-2017 | 343.5 | 0.1052 | linearisation-minus-2ll: 2 | yes |

### theophylline-saem

The same Model fitted with seeded SAEM, the algorithm saemix uses. Its -2LL is not compared: nlmixr2 computes SAEM's likelihood by Gaussian quadrature with few nodes, which saemix's linearised -2LL does not match within any useful tolerance. Dataset `benchmarks/datasets/theophylline-saemix.csv`.

SAEM, seed 1; 12 subjects, 120 observations; 3.4 s; covariance step succeeded.

| Quantity | Reference | Source | pk-harness | Difference | Tolerance | Within |
|---|---|---|---|---|---|---|
| KA (1/h) | 1.579 (SE 0.2947) | saemix-2017 | 1.576 | 0.01 published SE | published-se: 1 published SE | yes |
| VC (L) | 31.66 (SE 1.432) | saemix-2017 | 31.64 | 0.02 published SE | published-se: 1 published SE | yes |
| CL (L/h) | 1.552 (SE 0.9683) | saemix-2017 | 1.656 | 0.11 published SE | published-se: 1 published SE | yes |
| WT on CL | 0.0082 (SE 0.0089) | saemix-2017 | 0.007315 | 0.10 published SE | published-se: 1 published SE | yes |
| additive error SD (mg/L) | 0.7429 (SE 0.0569) | saemix-2017 | 0.7382 | 0.08 published SE | published-se: 1 published SE | yes |
| ω² of KA | 0.368 (SE 0.1668) | saemix-2017 | 0.3924 | 0.15 published SE | published-se: 1 published SE | yes |
| ω² of VC | 0.017 (SE 0.0096) | saemix-2017 | 0.01823 | 0.13 published SE | published-se: 1 published SE | yes |
| ω² of CL | 0.065 (SE 0.0324) | saemix-2017 | 0.06397 | 0.03 published SE | published-se: 1 published SE | yes |

### phenobarbital-focei

Phenobarbital in neonates, one compartment with IV boluses, CL and V proportional to weight, V larger when the Apgar score is below 5, proportional error: fit-model with FOCEi against NONMEM 7.4.2 with FOCE-I, from NONMEM's initial values. Dataset `benchmarks/datasets/phenobarbital.csv`.

FOCEi; 59 subjects, 155 observations; 1.8 s; covariance step succeeded.

| Quantity | Reference | Source | pk-harness | Difference | Tolerance | Within |
|---|---|---|---|---|---|---|
| CL (L/h) | 0.004696 (SE 0.00021) | nonmem-pheno | 0.004694 | 0.03% | same-method-theta: 2% | yes |
| VC (L) | 0.9843 (SE 0.0269) | nonmem-pheno | 0.9846 | 0.04% | same-method-theta: 2% | yes |
| LOWAPGR = 1 on VC, as a fractional change | 0.1589 (SE 0.08376) | nonmem-pheno | 0.1574 | 0.94% | same-method-theta: 2% | yes |
| ω² of CL | 0.02935 (SE 0.01342) | nonmem-pheno | 0.02976 | 1.40% | same-method-variance: 5% | yes |
| ω² of VC | 0.02791 (SE 0.007477) | nonmem-pheno | 0.02771 | 0.71% | same-method-variance: 5% | yes |
| proportional error variance | 0.01324 (SE 0.002279) | nonmem-pheno | 0.01321 | 0.26% | same-method-variance: 5% | yes |
| objective function | 586.3 | nonmem-pheno | 586.3 | 0.002156 | same-method-ofv: 0.5 | yes |

### simulated-two-compartment-focei

Simulated, 120 subjects at four dose levels: two compartments with first-order absorption, a power weight effect on CL, proportional error, against the true values. Initial values are derived by fit-model from the Dataset. Dataset `benchmarks/datasets/simulated-two-compartment.csv`.

FOCEi; 120 subjects, 2280 observations; 17.3 s; covariance step succeeded.

| Quantity | Reference | Source | pk-harness | Difference | Tolerance | Within |
|---|---|---|---|---|---|---|
| CL (L/h) | 4 | simulation | 4.275 | 2.29 SE of the estimate | truth-estimate-se: 3 SE of the estimate | yes |
| VC (L) | 70 | simulation | 73.13 | 1.34 SE of the estimate | truth-estimate-se: 3 SE of the estimate | yes |
| Q (L/h) | 4 | simulation | 3.565 | 1.64 SE of the estimate | truth-estimate-se: 3 SE of the estimate | yes |
| VP (L) | 40 | simulation | 38.11 | 1.35 SE of the estimate | truth-estimate-se: 3 SE of the estimate | yes |
| KA (1/h) | 1 | simulation | 1.003 | 0.05 SE of the estimate | truth-estimate-se: 3 SE of the estimate | yes |
| WT on CL | 0.75 | simulation | 0.9759 | 1.37 SE of the estimate | truth-estimate-se: 3 SE of the estimate | yes |
| proportional error SD | 0.2 | simulation | 0.2022 | 0.65 SE of the estimate | truth-estimate-se: 3 SE of the estimate | yes |
| ω² of CL | 0.08618 | simulation | 0.08151 | 5.42% | truth-variance: 40% | yes |
| ω² of VC | 0.08618 | simulation | 0.06787 | 21.2% | truth-variance: 40% | yes |
| ω² of KA | 0.08618 | simulation | 0.1015 | 17.8% | truth-variance: 40% | yes |

## Sources

- **saemix-2017**: Comets E, Lavenu A, Lavielle M. Parameter estimation in nonlinear mixed effect models using saemix, an R implementation of the SAEM algorithm. J Stat Softw 80(3):1-41, 2017. doi:10.18637/jss.v080.i03 (CC BY 3.0). Section 4.2, the printed results of theo.fit: fixed effects with SE, variances of random effects with SE, and -2LL computed by linearisation.
- **nonmem-pheno**: NONMEM 7.4.2 run of the PHENOBARB SIMPLE MODEL (FOCE with interaction), published as test data of Pharmpy (https://github.com/pharmpy/pharmpy, commit aa83c55464b8ba15bfd22c06199f9807668ee2e2, tests/testdata/nonmem/pheno_real.mod and pheno_real.ext, LGPL-3.0). Data: Grasela TH, Donn SM, Dev Pharmacol Ther 8:374-383, 1985. ../reference/nonmem-pheno_real.ext, copied unchanged: the final estimates (ITERATION -1000000000), their standard errors (-1000000001) and the objective function.
- **simulation**: The true parameter values ../datasets/make-simulated-two-compartment.R simulated simulated-two-compartment.csv from (fixed seed), after the rich single-dose design of Schoemaker R et al., CPT Pharmacometrics Syst Pharmacol 8:923-930, 2019, doi:10.1002/psp4.12471. The values at the top of ../datasets/make-simulated-two-compartment.R.

## Tolerances

- **published-se** (standardErrors 1): Another program and another estimation algorithm or likelihood approximation (saemix's SAEM with linearisation) on the same data and Model: their estimates differ by a fraction of the parameter's own uncertainty (Schoemaker et al. 2019 found nlmixr's FOCEi and SAEM within the spread of NONMEM's and Monolix's). A difference larger than the published standard error would be one the data can tell apart, which a wrong unit, structure or parameterisation gives and estimation differences do not. Parameters the data determine poorly, such as theophylline's uncentred weight effect on CL (published RSE 108%), may lie anywhere along that ridge, which this allows and a relative tolerance would not.
- **same-method-theta** (relative 0.02): The same Model, data and estimation method (FOCE with interaction) as the reference, so the same objective function: estimates differ only by where each optimiser stops. NONMEM's default asks for 3 significant digits (NSIG=3); 2% allows that and nlmixr2's own stopping rule several times over, and is far below the RSE of every typical value here (2.7-4.5%).
- **same-method-variance** (relative 0.05): As same-method-theta, for variances of random effects and residual error: the likelihood is flatter in them than in typical values (published RSEs 17-46%), so optimisers stopping at the same tolerance on the objective function leave them further apart.
- **same-method-ofv** (absolute 0.5): NONMEM's objective function and nlmixr2's FOCEi objective function leave out the same constant, so they are directly comparable; half a unit is well below 3.84, the smallest difference that changes a likelihood-ratio test for one parameter, and far above what two optimisers stopping at the same minimum leave.
- **linearisation-minus-2ll** (absolute 2): saemix computes -2LL by linearising the Model around each subject's random effects; FOCEi uses the same first-order conditional approximation, but at estimates found by another algorithm. saemix's own three approximations of this -2LL span 1.4 units (343.43 linearisation, 344.79 Gaussian quadrature, 344.82 importance sampling); 2 units allows that spread and stays below 3.84.
- **truth-estimate-se** (estimateStandardErrors 3): A single simulated Dataset's estimates differ from the true values by sampling error, which the fit's own standard error measures. Within 3 standard errors a chance miss is rare (about 0.3% per parameter), while a wrong unit, structure or parameterisation puts an estimate many standard errors away. Typical values are compared on the log scale they are estimated on.
- **truth-variance** (relative 0.4): fit-model reports no standard error for variances of random effects. With 120 subjects, the variance of 120 known random effects already varies by about sqrt(2/120) = 13% of it, so 40% is 3 of those, as truth-estimate-se allows 3 standard errors for the other parameters. Estimating the random effects from the data adds error and shrinkage, so the real standard error is larger: this catches a wrong variance, not a slightly imprecise one.
