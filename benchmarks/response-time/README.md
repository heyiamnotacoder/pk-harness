# NCA response-time benchmark

Measures how long NCA takes to answer, to check decision D25 (all calculation in R, kept warm) against the milestone 1 spec's target: NCA on a typical study Dataset returns "within a few seconds" (issue #2, story 50), read as **3 s**, decided before the first measurement (`TARGET_SECONDS` in `packages/benchmark/src/response-time/lib/results.ts`).

## How to run

With R and the pinned R packages installed (`pkh doctor`), from the repository root:

```sh
pnpm benchmark:response-time               # 10 cold, 10 background and 10 warm samples per Dataset
pnpm benchmark:response-time --repeats 3 --datasets theophylline
```

Each run adds `results/<start>-<platform>-<arch>.json` (every sample, the Datasets, the target, pk-harness, the nca Tool, R and R package versions, the commit, and the machine) and rewrites `results/summary.md` from every results file there. To add a machine, run it there and commit the new file and summary.

## What is timed

Each sample is one `nca` Tool call with default options through core's Tool runner, the path every way in shares (`pkh nca`, the Agent, MCP), from the call until the Run is recorded: R's work, the standalone R script and the Run's commit. Node's own start-up for `pkh nca` is not included.

- **Cold**: a new runner, so R starts and loads pkharness, PKNCA and jsonlite inside the call. This is `pkh nca`, which starts R per command.
- **Background**: the first NCA of a new warm runner, as the chat opens one (M2-9): R starts in the background with its packages loaded, during an untimed 5 s pause that stands for the user typing a request and the Agent answering it (`BACKGROUND_PAUSE_MS`). This is the chat's first Tool call.
- **Warm**: a warm runner whose R is already running, after one untimed warm-up NCA. This is every later Tool call in the chat.

Each Dataset is imported once into a Project of its own, untimed. Datasets: `theophylline.csv` (12 subjects, a typical study) and `simulated-oral.csv` (500 subjects, a large one); see `../datasets/README.md`. A row is within the target when its median is.

## Result (2026-12-05, a 4-CPU Linux cloud container)

See `results/summary.md` for the numbers. The first run (16:57 UTC, M1-10) measured cold and warm; the second (18:14 UTC, M2-9) adds background, with warm R in place.

- **A typical study meets the target, cold or warm.** Theophylline takes about 1 s cold and about 0.3 s warm. Starting R and loading its packages costs about 0.7 s per call, which is what keeping R warm saves.
- **A 500-subject Dataset does not**: about 10 s, cold or warm. Keeping R warm does not help here. Profiling the R side (`Rprof` on the `nca` method) puts about 90 % of the time inside `PKNCA::pk.nca` itself, about 20 ms per subject, so NCA passes 3 s somewhere around 150 subjects on this machine. Neither the JSON exchange nor the standalone script nor the git commit is a meaningful share.
- **Warm R (M2-9) gives the chat that saving from its first call.** Theophylline's first NCA in a chat takes about 0.4 s (background) instead of about 1.05 s (cold); later calls about 0.3 s. The first call is a little slower than later ones, since its R process has not yet run a method.
- **For D25**: keeping all calculation in R holds for typical studies, and a warm R process is worth having for the chat (about 0.7 s saved on every call) but is not what the target depends on. Large Datasets are bound by PKNCA's per-subject work, which a warm process cannot remove; splitting subjects across R workers is the lever there, tracked in issue #52.
