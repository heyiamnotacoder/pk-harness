import {
  createRunner,
  openProject,
  type Project,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";
import { formatRun } from "./format.ts";
import type { CliIo } from "./io.ts";

/** Run a Tool in the Project around the current folder, with a runner that is always closed. */
export async function withRunner<T>(
  io: CliIo,
  use: (project: Project, runner: ToolRunner) => Promise<T>,
): Promise<T> {
  const project = await openProject(io.cwd);
  const runner = createRunner();
  try {
    return await use(project, runner);
  } finally {
    await runner.close();
  }
}

/** Print a Run, or its error. Returns the process exit code. */
export function report(run: RunRecord, io: CliIo): number {
  if (run.status === "failed") {
    io.stderr(`Run ${run.id} ${run.tool.name} failed:\n${run.error?.message ?? "unknown error"}\n`);
    return 1;
  }
  io.stdout(formatRun(run));
  return 0;
}
