# pkharness (R engine)

The R package that performs every pharmacometric calculation for pk-harness (ADR-0001, ADR-0004). It is licensed GPL-3 (see `LICENSE.md`), separately from the Apache-2.0 TypeScript code, and the two sides talk only through JSON messages between processes (ADR-0006). Nothing in `packages/` may embed R or load it as a library.

## How pk-harness uses it

pk-harness starts `Rscript -e "pkharness::serve()"` and exchanges one JSON object per line over stdin and stdout. The protocol is documented at the top of `R/serve.R`; the methods Node may call are listed in `R/methods.R`:

| Method | What it computes |
|---|---|
| `versions` | R and package versions, also sent once at start-up. |
| `nca` | Single-dose NCA with PKNCA: per-subject parameters, the λz fit and its flags, and summary statistics (`R/nca.R`). |

Install it for local use with `R CMD INSTALL r` (needs `PKNCA` and `jsonlite`). The test suite installs it into its own library automatically.
