# NCA response times

Written by `pnpm benchmark:response-time` from the results files in this folder; do not edit by hand. Each sample is one NCA through core's Tool runner, from the call to the recorded Run. **Cold**: R starts and loads its packages inside the call, as `pkh nca` does. **Background**: the first call of a warm runner, as a chat opens one, whose R started in the background during a 5 s pause. **Warm**: R was already running. A row is within the target when its median is.

## 2026-12-05 16:57 UTC: linux 6.18.44-fc-v1252 x64

Intel(R) Xeon(R) Processor @ 2.10GHz, 4 CPUs, 16 GiB. pk-harness 0.0.0 (d44bb7043989), nca Tool 0.5.0, R 4.3.3, pkharness 0.1.0, PKNCA 0.12.1, jsonlite 1.8.8, Node v22.23.5.

| Dataset | Subjects | Mode | Samples | Median (s) | Min (s) | Max (s) | Within 3 s |
|---|---|---|---|---|---|---|---|
| theophylline | 12 | cold | 10 | 1.04 | 0.98 | 1.09 | yes |
| theophylline | 12 | warm | 10 | 0.29 | 0.28 | 0.30 | yes |
| simulated-oral | 500 | cold | 10 | 11.12 | 10.49 | 12.80 | no |
| simulated-oral | 500 | warm | 10 | 9.95 | 9.40 | 11.34 | no |

Over the 3 s target: simulated-oral cold (median 11.12 s), simulated-oral warm (median 9.95 s).

## 2026-12-05 18:14 UTC: linux 6.18.44-fc-v1252 x64

Intel(R) Xeon(R) Processor @ 2.10GHz, 4 CPUs, 16 GiB. pk-harness 0.0.0 (edb08321492e), nca Tool 0.5.0, R 4.3.3, pkharness 0.2.0, PKNCA 0.12.1, jsonlite 1.8.8, Node v22.23.5.

| Dataset | Subjects | Mode | Samples | Median (s) | Min (s) | Max (s) | Within 3 s |
|---|---|---|---|---|---|---|---|
| theophylline | 12 | cold | 10 | 1.05 | 0.98 | 1.20 | yes |
| theophylline | 12 | background | 10 | 0.41 | 0.39 | 0.56 | yes |
| theophylline | 12 | warm | 10 | 0.28 | 0.27 | 0.31 | yes |
| simulated-oral | 500 | cold | 10 | 10.70 | 10.35 | 11.10 | no |
| simulated-oral | 500 | background | 10 | 9.93 | 9.48 | 10.32 | no |
| simulated-oral | 500 | warm | 10 | 9.82 | 9.30 | 10.94 | no |

Over the 3 s target: simulated-oral cold (median 10.70 s), simulated-oral background (median 9.93 s), simulated-oral warm (median 9.82 s).

## 2026-12-09 19:34 UTC: linux 6.18.44-fc-v1422 x64

Intel(R) Xeon(R) Processor @ 2.30GHz, 4 CPUs, 16 GiB. pk-harness 0.1.0 (0d86e9ea4543-dirty), nca Tool 0.6.0, R 4.6.2, pkharness 0.15.1, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.2.1, rxode2 5.1.8, Node v22.23.5.

| Dataset | Subjects | Mode | Samples | Median (s) | Min (s) | Max (s) | Within 3 s |
|---|---|---|---|---|---|---|---|
| theophylline | 12 | cold | 10 | 0.82 | 0.72 | 0.99 | yes |
| theophylline | 12 | background | 10 | 0.46 | 0.38 | 0.58 | yes |
| theophylline | 12 | warm | 10 | 0.30 | 0.25 | 0.46 | yes |
| simulated-oral | 500 | cold | 10 | 8.27 | 7.81 | 9.89 | no |
| simulated-oral | 500 | background | 10 | 7.64 | 6.93 | 8.05 | no |
| simulated-oral | 500 | warm | 10 | 7.38 | 6.84 | 9.70 | no |

Over the 3 s target: simulated-oral cold (median 8.27 s), simulated-oral background (median 7.64 s), simulated-oral warm (median 7.38 s).
