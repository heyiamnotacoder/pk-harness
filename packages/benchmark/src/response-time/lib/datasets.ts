// The Datasets the benchmark times NCA on: a typical study (theophylline,
// 12 subjects) and a large simulated one (500 subjects). Sources and
// derivations: benchmarks/datasets/README.md.
import type { DatasetOrigin } from "@pkh/core";

export interface BenchmarkDataset {
  readonly name: string;
  /** The CSV file, relative to the folder the benchmark is given (the repository). */
  readonly file: string;
  /** The rest of the import-dataset input. */
  readonly import: {
    readonly origin: DatasetOrigin;
    /** Unit of each value column. */
    readonly units: Readonly<Record<string, string>>;
  };
}

const UNITS = { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" };

export const BENCHMARK_DATASETS: readonly BenchmarkDataset[] = [
  {
    name: "theophylline",
    file: "benchmarks/datasets/theophylline.csv",
    import: { origin: "public", units: UNITS },
  },
  {
    name: "simulated-oral",
    file: "benchmarks/datasets/simulated-oral.csv",
    import: { origin: "simulated", units: UNITS },
  },
];
