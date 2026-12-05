import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import { GitRepository } from "./git.ts";
import type { ProjectFile, RunDraft, RunRecord } from "./run-record.ts";

/** Where things live inside a Project folder. */
export const PROJECT_LAYOUT = {
  /** Marks a folder as a Project. */
  marker: "pkh-project.json",
  /** The Project's Dataset. */
  dataset: "dataset",
  /** One folder per Run, holding run.json. */
  runs: "runs",
  /** The latest Dataset Profile's plots. */
  profile: "profile",
  /** Reports, one per reported Run, with their figures. */
  reports: "reports",
} as const;

export class ProjectError extends Error {
  override readonly name: string = "ProjectError";
}

export class ProjectNotFoundError extends ProjectError {
  override readonly name = "ProjectNotFoundError";
}

/** One analysis effort on disk: a folder under git, holding its Dataset and Runs. */
export interface Project {
  readonly root: string;
  /** Read a Project file by Project-relative path. */
  readText(path: string): Promise<string>;
  exists(path: string): Promise<boolean>;
  /** Every Run's record, oldest first. */
  listRuns(): Promise<RunRecord[]>;
  /** A Run's record by id ("3" or "0003"). Throws ProjectError when there is no such Run. */
  readRun(id: string): Promise<RunRecord>;
  /**
   * Write the Run's files and its record, and commit them as one commit. If
   * anything fails, those paths are put back as they were.
   */
  recordRun(draft: RunDraft, files: readonly ProjectFile[]): Promise<RunRecord>;
}

const MARKER_CONTENT = `${JSON.stringify({ pkhProject: 1 }, null, 2)}\n`;

async function pathExists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

/** Create a Project in `dir` (created if missing): a new git repository with its first commit. */
export async function initProject(dir: string): Promise<Project> {
  const root = resolve(dir);
  if (await pathExists(join(root, PROJECT_LAYOUT.marker))) {
    throw new ProjectError(`${root} is already a pk-harness Project.`);
  }
  if (await pathExists(join(root, ".git"))) {
    throw new ProjectError(
      `${root} is already a git repository. Create the Project in a new folder.`,
    );
  }
  await mkdir(root, { recursive: true });
  const git = new GitRepository(root);
  await git.init();
  await writeFile(join(root, PROJECT_LAYOUT.marker), MARKER_CONTENT);
  await git.commit([PROJECT_LAYOUT.marker], "Create pk-harness Project");
  return new FolderProject(root, git);
}

/** Open the Project that contains `dir`, looking upwards from it. */
export async function openProject(dir: string): Promise<Project> {
  let current = resolve(dir);
  for (;;) {
    if (await pathExists(join(current, PROJECT_LAYOUT.marker))) {
      return new FolderProject(current, new GitRepository(current));
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new ProjectNotFoundError(
    `${resolve(dir)} is not inside a pk-harness Project. Run \`pkh init\` to create one first.`,
  );
}

class FolderProject implements Project {
  readonly root: string;
  readonly #git: GitRepository;

  constructor(root: string, git: GitRepository) {
    this.root = root;
    this.#git = git;
  }

  async readText(path: string): Promise<string> {
    return readFile(this.#resolve(path), "utf8");
  }

  async exists(path: string): Promise<boolean> {
    return pathExists(this.#resolve(path));
  }

  async listRuns(): Promise<RunRecord[]> {
    const runsDir = this.#resolve(PROJECT_LAYOUT.runs);
    const entries = (await pathExists(runsDir)) ? await readdir(runsDir) : [];
    const ids = entries
      .filter((entry) => /^[0-9]+$/.test(entry))
      .sort((a, b) => Number(a) - Number(b));
    return Promise.all(ids.map((id) => this.readRun(id)));
  }

  async readRun(id: string): Promise<RunRecord> {
    const padded = /^[0-9]+$/.test(id) ? id.padStart(4, "0") : id;
    const path = `${PROJECT_LAYOUT.runs}/${padded}/run.json`;
    if (!/^[0-9]+$/.test(id) || !(await this.exists(path))) {
      throw new ProjectError(`There is no Run ${padded} in this Project.`);
    }
    return JSON.parse(await this.readText(path)) as RunRecord;
  }

  async recordRun(draft: RunDraft, files: readonly ProjectFile[]): Promise<RunRecord> {
    const writes = files.map((file) => ({ ...file, path: this.#checkWritable(file.path) }));
    const paths = writes.map((write) => write.path);
    const id = await this.#nextRunId();
    const record: RunRecord = { ...draft, id, files: paths };
    const recordPath = `${PROJECT_LAYOUT.runs}/${id}/run.json`;
    const all = [...paths, recordPath];
    try {
      for (const write of writes) await this.#write(write.path, write.content);
      await this.#write(recordPath, `${JSON.stringify(record, null, 2)}\n`);
      const status = draft.status === "failed" ? " (failed)" : "";
      await this.#git.commit(all, `Run ${id} ${draft.tool.name}${status}: ${draft.summary}`);
    } catch (error) {
      await this.#git.restore(all);
      throw error;
    }
    return record;
  }

  async #write(path: string, content: string): Promise<void> {
    const absolute = this.#resolve(path);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, content);
  }

  async #nextRunId(): Promise<string> {
    const runsDir = this.#resolve(PROJECT_LAYOUT.runs);
    const entries = (await pathExists(runsDir)) ? await readdir(runsDir) : [];
    const numbers = entries.map(Number).filter((n) => Number.isInteger(n));
    return String(Math.max(0, ...numbers) + 1).padStart(4, "0");
  }

  /** Normalise a Project-relative path a Run may write, refusing anything outside its own files. */
  #checkWritable(path: string): string {
    const normalized = normalize(path).split(sep).join("/");
    // Compared case-insensitively: macOS and Windows file systems ignore case.
    const lower = normalized.toLowerCase();
    const top = lower.split("/")[0];
    if (
      isAbsolute(path) ||
      lower.startsWith("../") ||
      lower === ".." ||
      top === ".git" ||
      top === PROJECT_LAYOUT.runs ||
      lower === PROJECT_LAYOUT.marker.toLowerCase()
    ) {
      throw new ProjectError(`A Run may not write "${path}".`);
    }
    return normalized;
  }

  #resolve(path: string): string {
    const absolute = resolve(this.root, path);
    if (absolute !== this.root && !absolute.startsWith(this.root + sep)) {
      throw new ProjectError(`"${path}" is outside the Project.`);
    }
    return absolute;
  }
}
