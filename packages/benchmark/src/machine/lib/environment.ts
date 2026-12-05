// What a results file records about where it ran: the repository commit, and
// the machine, operating system and Node version.
import { execFile } from "node:child_process";
import { arch, cpus, release, totalmem, version } from "node:os";
import { promisify } from "node:util";
import { z } from "zod";

const run = promisify(execFile);

export const environmentSchema = z.object({
  os: z.object({ platform: z.string(), release: z.string(), version: z.string() }),
  machine: z.object({
    arch: z.string(),
    cpu: z.string(),
    cpus: z.number().int(),
    memoryGiB: z.number(),
  }),
  node: z.string(),
});

export type Environment = z.output<typeof environmentSchema>;

/** R and its packages as a benchmark's Runs recorded them; `null` when no Run used R. */
export const rVersionsSchema = z
  .object({ version: z.string(), packages: z.record(z.string(), z.string()) })
  .nullable();

/** The repository's commit, with `-dirty` when files differ from it; `null` when git cannot tell. */
export async function repositoryCommit(root: string): Promise<string | null> {
  try {
    const { stdout: commit } = await run("git", ["rev-parse", "--short=12", "HEAD"], { cwd: root });
    const { stdout: status } = await run("git", ["status", "--porcelain"], { cwd: root });
    return `${commit.trim()}${status.trim() === "" ? "" : "-dirty"}`;
  } catch {
    return null;
  }
}

export function environment(): Environment {
  const processors = cpus();
  return {
    os: { platform: process.platform, release: release(), version: version() },
    machine: {
      arch: arch(),
      cpu: processors[0]?.model.trim() ?? "unknown",
      cpus: processors.length,
      memoryGiB: Math.round(totalmem() / 2 ** 30),
    },
    node: process.version,
  };
}
