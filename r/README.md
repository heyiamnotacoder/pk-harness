# pkharness (R engine)

The R package that performs every pharmacometric calculation for pk-harness (ADR-0001, ADR-0004). It is licensed GPL-3 (see `LICENSE.md`), separately from the Apache-2.0 TypeScript code, and the two sides talk only through JSON messages between processes (ADR-0006). Nothing in `packages/` may embed R or load it as a library.

## How pk-harness uses it

pk-harness starts `Rscript -e "pkharness::serve()"` and exchanges one JSON object per line over stdin and stdout. For a chat it starts `pkharness::serve(warm = TRUE)` in the background, which loads the packages the methods use before saying it is ready, so the first request does not wait for them (D25). The protocol is documented at the top of `R/serve.R`; the methods Node may call are listed in `R/methods.R`:

| Method | What it computes |
|---|---|
| `versions` | R and package versions, also sent once at start-up. |
| `script` | The standalone R script that reproduces earlier calls without pk-harness (`R/script.R`): the engine's code as loaded, each call's params as the JSON text sent, and code that writes the results as JSON. Saved with each Run as `runs/<id>/reproduce.R`. |
| `nca` | NCA with PKNCA after a single dose (`R/nca.R`) or at steady state over the last dose (`R/nca-steady-state.R`): per-subject parameters, the λz fit and its flags, and summary statistics. |
| `profile` | The Dataset Profile (`R/profile.R`): summary statistics of the values pk-harness selected per column, the range of sampling times and of times after dose, and mean and individual concentration–time plots as SVG text, written by `R/svg.R` without a graphics device (R's `svg()` needs cairo, which R for macOS loads from XQuartz). |
| `fit_model` | Fits a Model Specification with nlmixr2 (`R/fit.R`): prepares the data (doses in the dose basis, BLQ records dropped or censored, covariates renamed `cov1`, `cov2`, ...), derives the initial values the Specification leaves out (`R/initial-values.R`), writes the nlmixr2 model code (`R/model.R`) and fits it with FOCEi or seeded SAEM. Returns estimates, variability, covariate effects, correlations, residual error, OFV, AIC, BIC, convergence, counts, each subject's parameters, the fitted Model as code and the record-level predictions as CSV text. nlmixr2est and rxode2 (Suggests) load on the first call; rxode2 compiles into the folder `PKH_MODEL_CACHE` names. |
| `simulate_regimen` | Simulates candidate Regimens from a fitted Model with rxode2 (`R/simulate.R`): rebuilds the Model's code through the Custom Model check (ADR-0007), draws subjects from its between-subject variability and, for replicate trials, parameters from its covariance matrix, with covariates resampled from the Dataset or stated; the same subjects for every Regimen. Returns each Regimen's probability of target attainment per Exposure Target (and MIC), exposure percentiles, and concentration percentile bands as CSV text. |
| `concentration_plots` | A report's concentration–time plots (`R/report.R`): the Profile's individual and mean plots as SVG text, for the records an NCA analysed. |
| `simulation_plots` | A simulation report's plots (`R/report.R`): each Regimen's concentration percentile bands, and each MIC target's PTA against the MIC on a logarithmic axis, as SVG text, from a simulate-regimen Run's bands file and results. |
| `reproduce_published_model` | Checks a Published Model against its paper (`R/published.R`): builds the Model text through the Custom Model check (ADR-0007), computes Derived Covariates (Cockcroft-Gault with its weight, floor and cap; ideal and lean body weight; body surface area) from patient inputs in their units, creatinine converted between mass and molar units through its molar mass, and computes each stated result: a covariate, a typical parameter (η = 0), or a steady-state AUC over 24 hours, peak or trough on a Regimen. Returns each computed value with its relative difference from the paper's and whether it is within tolerance. |
| `individualize_dose` | One patient's Dosing Range from a Published Model (`R/individualize.R`): covariates as `reproduce_published_model` computes them, extrapolation warnings against the population's ranges, the patient's parameters a priori (η = 0) or by maximum a posteriori from their levels with θ, Ω and σ fixed (nlmixr2est `posthoc`), and for each practical interval every dose on the drug's grid simulated to steady state and judged against every target as `simulate_regimen` judges it, with, on request, the probability of meeting every target from samples of the patient's remaining uncertainty. |
| `patient_extrapolation` | Each Published Model's extrapolation warnings for one patient (`R/individualize.R`), as `individualize_dose` gives them, so that `individualize-dose` can use by default the Models whose population takes the patient (M5-4). |

Install it for local use with `pkh doctor`, or with `R CMD INSTALL r` once the packages in `renv.lock` are installed. The test suite installs it into its own library automatically.

## Pinned package versions

`renv.lock` pins the exact version of every package pkharness imports and of their dependencies, so a result can name the software that produced it (for example in a paper's methods). Packages that ship with R (base and recommended, such as nlme) are left out: they come with the R version, which every Run records.

pk-harness keeps these packages in an R library of its own, one folder per R version (`~/.local/share/pk-harness/R/<x.y>` on Linux, `~/Library/Application Support/pk-harness/R/<x.y>` on macOS, `%LOCALAPPDATA%\pk-harness\R\<x.y>` on Windows; `PKH_R_LIBRARY` overrides the root), placed ahead of the user's own R library whenever pk-harness starts R. `pkh doctor` compares what R loads with the lockfile and, once the user agrees, installs the pinned versions there with `renv::restore()`, so the packages the user's other R work relies on are never changed. Model fitting's packages, nlmixr2est and rxode2, and rsvg, which rasterises diagnostic plots to PNG for the Agent (`DESCRIPTION`'s Suggests), are pinned too, with their dependencies. `pkh doctor` reports them as optional and installs them on their own, because rxode2 needs the compiler and can take long to build; NCA works without them. (The `nlmixr2` meta-package, which only attaches these and plotting packages, is not needed.)

When `DESCRIPTION`'s Imports or Suggests change, regenerate the lockfile from a clean library holding only those packages from CRAN, so that nothing else from the machine leaks in (run from the repository root):

```r
lib <- tempfile("pkh-lock-"); dir.create(lib)
assign(".lib.loc", c(lib, .Library), envir = environment(.libPaths))  # ignore site libraries
packages <- c("jsonlite", "PKNCA", "nlmixr2est", "rxode2", "rsvg", "renv")  # Imports, Suggests and renv
install.packages(packages, lib = lib, repos = "https://cloud.r-project.org")
options(repos = c(CRAN = "https://cloud.r-project.org"))
lock <- renv::lockfile_create(project = "r", libpaths = c(lib, .Library), packages = packages)
lock$Packages <- Filter(function(p) is.null(p$Priority), lock$Packages)  # these come with R
renv::lockfile_write(lock, file = "r/renv.lock")
```

On Linux, installing from Posit Package Manager's binaries (with `HTTPUserAgent` naming your R version) is much faster than building from source, and gives the same CRAN versions.

The pk-harness test suite fails if `DESCRIPTION` imports or suggests a package that `renv.lock` does not pin.
