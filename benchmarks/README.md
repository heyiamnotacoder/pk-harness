# Benchmarks

Validation and performance benchmarks for the paper (ROADMAP, Publication), collected in [VALIDATION.md](VALIDATION.md) by `pnpm benchmark:validation`: NCA against reference values (arm 1), Population PK estimates against reference results (arm 2), Agent reliability (arm 3), TDM Dosing Ranges against source papers' worked examples (arm 4), plus response-time measurements (issue #12). Each benchmark saves its results here with the machine, OS, R and package versions.

`datasets/` holds the public datasets the benchmarks and tests use, and `reference/` the results other software computed on them, each with its source.

`nca/` holds the NCA validation (arm 1): its cases against Phoenix WinNonlin's and NonCompart's published results, how to run it, and its results.

`agent/` holds the Agent reliability benchmark (arm 3, first part): its versioned tasks, how to run it with real API keys, and its results.

`poppk/` holds the Population PK validation (arm 2): its cases with their reference values, sources and tolerances, how to run it, and its results.

`dosing/` holds the dose individualization validation (arm 4): its cases from the source papers' worked examples, with their tolerances, how to run it, and its results.

`response-time/` holds the NCA response-time benchmark (issue #12): how to run it, what it times, its results per machine and what they say about D25.

`VALIDATION.md` is the report for the paper: each arm's and the response-time benchmark's newest results, with what they compared and the versions and machine they ran on. Regenerate it with `pnpm benchmark:validation` after saving new results; `packages/benchmark/tests/validation.test.ts` fails while it is out of date.
