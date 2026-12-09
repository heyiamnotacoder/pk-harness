// What the validation report reads: the results each benchmark saved under
// benchmarks/<benchmark>/results/, through that benchmark's own reader, so a
// file it cannot read fails here as it would there.
import { access } from "node:fs/promises";
import { join } from "node:path";
import { readDosingResults, type DosingResults } from "../../dosing/index.ts";
import { readNcaResults, type NcaResults } from "../../nca/index.ts";
import { readPopPkResults, type PopPkResults } from "../../poppk/index.ts";
import { readResults, type BenchmarkResults } from "../../results/index.ts";
import { readResponseTimes, type ResponseTimeResults } from "../../response-time/index.ts";

/** The newest results of each arm (every file for arm 3, summarized across); null or empty when none were saved. */
export interface ValidationInputs {
  readonly nca: NcaResults | null;
  readonly popPk: PopPkResults | null;
  readonly agent: readonly BenchmarkResults[];
  readonly dosing: DosingResults | null;
  readonly responseTime: ResponseTimeResults | null;
}

/** Reads every arm's results from the `benchmarks` folder. */
export async function readValidationInputs(benchmarks: string): Promise<ValidationInputs> {
  const all = async <T>(name: string, read: (folder: string) => Promise<T[]>): Promise<T[]> => {
    const folder = join(benchmarks, name, "results");
    try {
      await access(folder);
    } catch {
      return [];
    }
    return read(folder);
  };
  // Every reader returns files oldest first.
  return {
    nca: (await all("nca", readNcaResults)).at(-1) ?? null,
    popPk: (await all("poppk", readPopPkResults)).at(-1) ?? null,
    agent: await all("agent", readResults),
    dosing: (await all("dosing", readDosingResults)).at(-1) ?? null,
    responseTime: (await all("response-time", readResponseTimes)).at(-1) ?? null,
  };
}
