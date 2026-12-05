import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import { GitRepository } from "./git.ts";
import { runRecordSchema, type ProjectFile, type RunDraft, type RunRecord } from "./run-record.ts";

/** Where things live inside a Project folder. */
export const PROJECT_LAYOUT = {
  /** Marks a folder as a Project. */
  marker: "pkh-project.json",
  /** The Project's Dataset. */
  dataset: "dataset",
  /** One folder per Run, holding run.json and, for Runs that used R, reproduce.R. */
  runs: "runs",
} as const;

/** The files in a Run's own folder. */
const RUN_FILES = { record: "run.json", script: "reproduce.R" } as const;

export class ProjectError extends Error {
  override readonly name: string = "ProjectError";
}

export class ProjectNotFoundError extends ProjectError {
  override readonly name = "ProjectNotFoundError";
}

/** Reading a Project's files, as it is now or as it was at some point in its history. */
export interface ProjectReader {
  /** Read a Project file by Project-relative path. */
  readText(path: string): Promise<string>;
  exists(path: string): Promise<boolean>;
}

/** What a Run is recorded with besides its draft and files. */
export interface RecordRunOptions {
  /** The standalone R script that reproduces the Run, saved as runs/<id>/reproduce.R. */
  readonly script?: string;
}

/** The Project's committed files just before a Run and just after it. */
export interface AroundRun {
  readonly before: ProjectReader;
  readonly after: ProjectReader;
}

/** One analysis effort on disk: a folder under git, holding its Dataset and Runs. */
export interface Project extends ProjectReader {
  readonly root: string;
  /**
   * Write the Run's files, its record and its script, and commit them as one
   * commit. If anything fails, those paths are put back as they were.
   */
  recordRun(
    draft: RunDraft,
    files: readonly ProjectFile[],
    options?: RecordRunOptions,
  ): Promise<RunRecord>;
  /** Every Run, oldest first. */
  listRuns(): Promise<RunRecord[]>;
  /** One Run, by its id with or without leading zeros ("0003" or "3"). */
  readRun(id: string): Promise<RunRecord>;
  /** The Project as committed just before a Run and just after it, read from git. */
  aroundRun(id: string): Promise<AroundRun>;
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

/** The error for reading a file the Project does not have, the same now and at any revision. */
function missingFile(path: string): ProjectError {
  return new ProjectError(`The Project has no file "${path}".`);
}

/** A Run id in its stored form: digits, padded to four ("3" becomes "0003"). */
function runId(id: string): string {
  if (!/^\d+$/.test(id)) throw new ProjectError(`"${id}" is not a Run id: Run ids are numbers.`);
  return id.padStart(4, "0");
}

class FolderProject implements Project {
  readonly root: string;
  readonly #git: GitRepository;

  constructor(root: string, git: GitRepository) {
    this.root = root;
    this.#git = git;
  }

  async readText(path: string): Promise<string> {
    if (!(await this.exists(path))) throw missingFile(path);
    return readFile(this.#resolve(path), "utf8");
  }

  async exists(path: string): Promise<boolean> {
    return pathExists(this.#resolve(path));
  }

  async recordRun(
    draft: RunDraft,
    files: readonly ProjectFile[],
    options: RecordRunOptions = {},
  ): Promise<RunRecord> {
    const writes = files.map((file) => ({ ...file, path: this.#checkWritable(file.path) }));
    const paths = writes.map((write) => write.path);
    const id = await this.#nextRunId();
    const folder = `${PROJECT_LAYOUT.runs}/${id}`;
    if (options.script !== undefined) {
      writes.push({ path: `${folder}/${RUN_FILES.script}`, content: options.script });
    }
    const script = options.script === undefined ? null : `${folder}/${RUN_FILES.script}`;
    const record: RunRecord = { ...draft, id, files: paths, script };
    const recordPath = `${folder}/${RUN_FILES.record}`;
    const all = [...writes.map((write) => write.path), recordPath];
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

  async listRuns(): Promise<RunRecord[]> {
    const ids = (await this.#runIds()).sort((a, b) => Number(a) - Number(b));
    return Promise.all(ids.map((id) => this.readRun(id)));
  }

  async readRun(id: string): Promise<RunRecord> {
    const path = `${PROJECT_LAYOUT.runs}/${runId(id)}/${RUN_FILES.record}`;
    if (!(await this.exists(path))) {
      throw new ProjectError(`There is no Run ${runId(id)} in this Project.`);
    }
    const parsed = runRecordSchema.safeParse(JSON.parse(await this.readText(path)));
    if (!parsed.success) throw new ProjectError(`${path} is not a valid Run record.`);
    return parsed.data;
  }

  async aroundRun(id: string): Promise<AroundRun> {
    const path = `${PROJECT_LAYOUT.runs}/${runId(id)}/${RUN_FILES.record}`;
    const commit = await this.#git.commitAdding(path);
    if (commit === null) throw new ProjectError(`There is no Run ${runId(id)} in this Project.`);
    return { before: this.#at(`${commit}^`), after: this.#at(commit) };
  }

  /** The Project's files at a git revision. */
  #at(revision: string): ProjectReader {
    const git = this.#git;
    const relative = (path: string) => {
      const absolute = this.#resolve(path);
      return absolute === this.root ? "" : absolute.slice(this.root.length + 1).split(sep).join("/");
    };
    const exists = (path: string) => this.#git.has(revision, relative(path));
    return {
      async readText(path) {
        if (!(await exists(path))) throw missingFile(path);
        return git.show(revision, relative(path));
      },
      exists,
    };
  }

  async #write(path: string, content: string): Promise<void> {
    const absolute = this.#resolve(path);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, content);
  }

  async #runIds(): Promise<string[]> {
    const runsDir = this.#resolve(PROJECT_LAYOUT.runs);
    const entries = (await pathExists(runsDir)) ? await readdir(runsDir) : [];
    return entries.filter((entry) => /^\d+$/.test(entry));
  }

  async #nextRunId(): Promise<string> {
    const numbers = (await this.#runIds()).map(Number);
    return runId(String(Math.max(0, ...numbers) + 1));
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
