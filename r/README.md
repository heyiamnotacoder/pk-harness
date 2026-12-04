# pkharness (R engine)

The R package that performs every pharmacometric calculation for pk-harness (ADR-0001, ADR-0004). It is licensed GPL-3 (see `LICENSE.md`), separately from the Apache-2.0 TypeScript code, and the two sides talk only through JSON messages between processes (ADR-0006). Nothing in `packages/` may embed R or load it as a library.

## How pk-harness uses it

pk-harness starts `Rscript -e "pkharness::serve()"` and exchanges one JSON object per line over stdin and stdout. The protocol is documented at the top of `R/serve.R`; the methods Node may call are listed in `R/methods.R`:

| Method | What it computes |
|---|---|
| `versions` | R and package versions, also sent once at start-up. |
| `nca` | Cmax, Tmax and AUClast per subject with PKNCA (linear trapezoidal rule). |

Install it for local use with `pkh doctor`, or with `R CMD INSTALL r` once the packages in `renv.lock` are installed. The test suite installs it into its own library automatically.

## Pinned package versions

`renv.lock` pins the exact version of every package pkharness imports and of their dependencies, so a result can name the software that produced it (for example in a paper's methods). `pkh doctor` compares the user's R library with it and, once the user agrees, installs those versions with `renv::restore()`. Packages that only later milestones need (rxode2, nlmixr2) are not pinned yet; `pkh doctor` reports them for information.

When `DESCRIPTION`'s Imports change, regenerate the lockfile from a clean library holding only those packages from CRAN, so that nothing else from the machine leaks in (run from the repository root):

```r
lib <- tempfile("pkh-lock-"); dir.create(lib)
assign(".lib.loc", c(lib, .Library), envir = environment(.libPaths))  # ignore site libraries
install.packages(c("jsonlite", "PKNCA", "renv"), lib = lib, repos = "https://cloud.r-project.org")
lock <- renv::lockfile_create(type = "explicit", project = "r", libpaths = c(lib, .Library))
renv::lockfile_write(lock, file = "r/renv.lock")
```

The pk-harness test suite fails if `DESCRIPTION` imports a package that `renv.lock` does not pin.
