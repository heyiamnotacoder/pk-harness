// The summary judges each Dataset and mode by its median against the target
// from the milestone 1 spec, and says which, if any, miss it.
import { expect, test } from "vitest";
import { responseTimeMarkdown, type ResponseTimeResults } from "../index.ts";

const results: ResponseTimeResults = {
  format: 1,
  startedAt: "2026-12-05T12:00:00.000Z",
  finishedAt: "2026-12-05T12:05:00.000Z",
  targetSeconds: 3,
  settings: { repeats: 4 },
  datasets: [
    {
      name: "theophylline",
      file: "benchmarks/datasets/theophylline.csv",
      subjects: 12,
      observations: 132,
    },
    {
      name: "simulated-oral",
      file: "benchmarks/datasets/simulated-oral.csv",
      subjects: 500,
      observations: 6500,
    },
  ],
  measurements: [
    { dataset: "theophylline", mode: "cold", samplesMs: [1300, 1200, 1250, 4000] },
    { dataset: "theophylline", mode: "warm", samplesMs: [300, 250, 280, 260] },
    { dataset: "simulated-oral", mode: "cold", samplesMs: [10100, 10000, 10300, 10200] },
    { dataset: "simulated-oral", mode: "warm", samplesMs: [9000, 9100, 9200, 9300] },
  ],
  versions: {
    pkh: "0.1.0",
    commit: "abc123def456",
    nca: "0.5.0",
    r: { version: "4.4.1", packages: { pkharness: "0.5.0", PKNCA: "0.12.1", jsonlite: "1.8.8" } },
  },
  environment: {
    os: { platform: "linux", release: "6.8.0", version: "#1 SMP" },
    machine: { arch: "x64", cpu: "Test CPU", cpus: 4, memoryGiB: 16 },
    node: "v22.20.0",
  },
};

test("each row's median is judged against the target; the verdict names the misses", () => {
  const markdown = responseTimeMarkdown([results]);
  // Medians of an even number of samples are the mean of the middle two.
  expect(markdown).toContain("| theophylline | 12 | cold | 4 | 1.28 | 1.20 | 4.00 | yes |");
  expect(markdown).toContain("| theophylline | 12 | warm | 4 | 0.27 | 0.25 | 0.30 | yes |");
  expect(markdown).toContain("| simulated-oral | 500 | warm | 4 | 9.15 | 9.00 | 9.30 | no |");
  expect(markdown).toContain(
    "Over the 3 s target: simulated-oral cold (median 10.15 s), simulated-oral warm (median 9.15 s).",
  );
  expect(markdown).toContain("R 4.4.1, pkharness 0.5.0, PKNCA 0.12.1, jsonlite 1.8.8");
  expect(markdown).toContain("Test CPU");
});
