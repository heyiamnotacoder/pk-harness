// Results files: one JSON file per benchmark run, named by when it started
// and the language model, so runs never overwrite each other.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { benchmarkResults, type BenchmarkResults } from "./records.ts";

/** Writes `results` into `folder` and returns the file's path. */
export async function writeResults(folder: string, results: BenchmarkResults): Promise<string> {
  await mkdir(folder, { recursive: true });
  const started = results.startedAt.replace(/\.\d+Z$/, "Z").replaceAll(":", "-");
  const name = [started, results.connection.service, results.connection.languageModel]
    .map((part) => part.replaceAll(/[^\w.-]+/g, "_"))
    .join("-");
  const file = join(folder, `${name}.json`);
  await writeFile(file, `${JSON.stringify(results, null, 2)}\n`);
  return file;
}

/** Every results file (`*.json`) in `folder`, oldest first. Fails naming a file it cannot read. */
export async function readResults(folder: string): Promise<BenchmarkResults[]> {
  const names = (await readdir(folder)).filter((name) => name.endsWith(".json")).sort();
  const files: BenchmarkResults[] = [];
  for (const name of names) {
    const path = join(folder, name);
    let json: unknown;
    try {
      json = JSON.parse(await readFile(path, "utf8"));
    } catch (error) {
      throw new Error(`${path} is not valid JSON.`, { cause: error });
    }
    const parsed = benchmarkResults.safeParse(json);
    if (!parsed.success) {
      throw new Error(
        `${path} is not a benchmark results file: ${parsed.error.issues
          .slice(0, 3)
          .map((issue) => `${issue.path.join(".") || "(file)"}: ${issue.message}`)
          .join("; ")}`,
      );
    }
    files.push(parsed.data);
  }
  return files;
}
