// The Agent benchmark's results files, named by when the run started and the
// language model.
import { readResultsFiles, writeResultsFile } from "../../files/index.ts";
import { benchmarkResults, type BenchmarkResults } from "./records.ts";

/** Writes `results` into `folder` and returns the file's path. */
export function writeResults(folder: string, results: BenchmarkResults): Promise<string> {
  const { service, languageModel } = results.connection;
  return writeResultsFile(folder, results.startedAt, [service, languageModel], results);
}

/** Every results file (`*.json`) in `folder`, oldest first. Fails naming a file it cannot read. */
export function readResults(folder: string): Promise<BenchmarkResults[]> {
  return readResultsFiles(folder, benchmarkResults, "a benchmark results file");
}
