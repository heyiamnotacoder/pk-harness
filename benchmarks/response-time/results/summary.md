# NCA response times

Written by `pnpm benchmark:response-time` from the results files in this folder; do not edit by hand. Each sample is one NCA through core's Tool runner, from the call to the recorded Run. **Cold**: R starts and loads its packages inside the call. **Warm**: R was already running. A row is within the target when its median is.

## 2026-12-05 16:57 UTC: linux 6.18.44-fc-v1252 x64

Intel(R) Xeon(R) Processor @ 2.10GHz, 4 CPUs, 16 GiB. pk-harness 0.0.0 (d44bb7043989), nca Tool 0.5.0, R 4.3.3, pkharness 0.1.0, PKNCA 0.12.1, jsonlite 1.8.8, Node v22.23.5.

| Dataset | Subjects | Mode | Samples | Median (s) | Min (s) | Max (s) | Within 3 s |
|---|---|---|---|---|---|---|---|
| theophylline | 12 | cold | 10 | 1.04 | 0.98 | 1.09 | yes |
| theophylline | 12 | warm | 10 | 0.29 | 0.28 | 0.30 | yes |
| simulated-oral | 500 | cold | 10 | 11.12 | 10.49 | 12.80 | no |
| simulated-oral | 500 | warm | 10 | 9.95 | 9.40 | 11.34 | no |

Over the 3 s target: simulated-oral cold (median 11.12 s), simulated-oral warm (median 9.95 s).
