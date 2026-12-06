import { access, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import { GitRepository } from "./git.ts";
import { PROJECT_LAYOUT, ProjectError, ProjectNotFoundError, SAVED_FOLDERS } from "./layout.ts";
import {
  createReader,
  noSuchRun,
  RUN_FILES,
  runId,
  runIds,
  type FileSource,
  type ProjectReader,
} from "./reader.ts";
import type { ProjectFile, RunDraft, RunFile, RunRecord } from "./run-record.ts";

/** What a Run is recorded with besides its draft and files. */
export interface RecordRunOptions {
  /** The standalone R script that reproduces the Run, saved as runs/<id>/reproduce.R. */
  readonly script?: string;
  /** Files kept in the Run's own folder, runs/<id>/<name>, where a name may hold one folder. */
  readonly runFiles?: readonly RunFile[];
}

/** The Project's committed files and Runs just before a Run and just after it. */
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
  /** The Project as committed just before a Run and just after it, read from git. */
  aroundRun(id: string): Promise<AroundRun>;
  /**
   * Write files that are not a Run's, such as transcripts, and commit them as
   * one commit. Only paths under the folders kept for them (`SAVED_FOLDERS`)
   * may be saved. If anything fails, those paths are put back as they were.
   */
  saveFiles(files: readonly ProjectFile[], message: string): Promise<void>;
}

/** A plain file or folder name: not hidden, no separators. */
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Check the names of a Run's own files: plain file names, or a plain folder
 * and file name (a Candidate Model's files, "two-cmt/model.R"), none of them
 * the record's or the script's, and no two the same once case is ignored
 * (macOS and Windows file systems would write them to one file).
 */
function checkRunFileNames(files: readonly RunFile[]): void {
  const reserved = Object.values(RUN_FILES).map((name) => name.toLowerCase());
  const seen = new Set<string>();
  const folders = new Set<string>();
  for (const { name } of files) {
    const folded = name.toLowerCase();
    const parts = name.split("/");
    if (
      parts.length > 2 ||
      !parts.every((part) => PLAIN_NAME.test(part)) ||
      reserved.includes(folded.split("/")[0] ?? "")
    ) {
      throw new ProjectError(
        `"${name}" cannot be a Run's own file: give a plain file name, or a folder and a file name such as two-cmt/model.R, other than ${Object.values(RUN_FILES).join(" and ")}.`,
      );
    }
    if (seen.has(folded)) {
      throw new ProjectError(`"${name}" is given twice as a Run's own file.`);
    }
    seen.add(folded);
    if (parts.length === 2) folders.add(folded.split("/")[0] ?? "");
  }
  const clash = files.find(({ name }) => folders.has(name.toLowerCase()));
  if (clash !== undefined) {
    throw new ProjectError(`"${clash.name}" is both a file and a folder of the Run's own files.`);
  }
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

/** A Project path as git and Run records spell it, whatever the operating system. */
function forwardSlashes(path: string): string {
  return path.split(sep).join("/");
}

class FolderProject implements Project {
  readonly root: string;
  readonly #git: GitRepository;
  readonly #files: FileSource;
  readonly #reader: ProjectReader;

  constructor(root: string, git: GitRepository) {
    this.root = root;
    this.#git = git;
    this.#files = {
      read: async (path) => {
        const absolute = this.#resolve(path);
        return (await pathExists(absolute)) ? readFile(absolute, "utf8") : undefined;
      },
      readBytes: async (path) => {
        const absolute = this.#resolve(path);
        return (await pathExists(absolute)) ? new Uint8Array(await readFile(absolute)) : undefined;
      },
      exists: (path) => pathExists(this.#resolve(path)),
      list: async (folder) => {
        const absolute = this.#resolve(folder);
        return (await pathExists(absolute)) ? readdir(absolute) : [];
      },
    };
    this.#reader = createReader(this.#files);
  }

  readText(path: string): Promise<string> {
    return this.#reader.readText(path);
  }

  readBytes(path: string): Promise<Uint8Array> {
    return this.#reader.readBytes(path);
  }

  listFiles(folder: string): Promise<string[]> {
    return this.#reader.listFiles(folder);
  }

  exists(path: string): Promise<boolean> {
    return this.#reader.exists(path);
  }

  listRuns(): Promise<RunRecord[]> {
    return this.#reader.listRuns();
  }

  readRun(id: string): Promise<RunRecord> {
    return this.#reader.readRun(id);
  }

  async recordRun(
    draft: RunDraft,
    files: readonly ProjectFile[],
    options: RecordRunOptions = {},
  ): Promise<RunRecord> {
    const writes: { path: string; content: string | Uint8Array }[] = files.map((file) => ({
      ...file,
      path: this.#checkWritable(file.path),
    }));
    const paths = writes.map((write) => write.path);
    const runFileList = options.runFiles ?? [];
    checkRunFileNames(runFileList);
    const id = await this.#nextRunId();
    const folder = `${PROJECT_LAYOUT.runs}/${id}`;
    const scriptPath = `${folder}/${RUN_FILES.script}`;
    if (options.script !== undefined) writes.push({ path: scriptPath, content: options.script });
    const script = options.script === undefined ? null : scriptPath;
    const runFiles = runFileList.map((file) => ({
      path: `${folder}/${file.name}`,
      content: file.content,
    }));
    writes.push(...runFiles);
    const record: RunRecord = {
      ...draft,
      id,
      files: paths,
      script,
      runFiles: runFiles.map((file) => file.path),
    };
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

  async aroundRun(id: string): Promise<AroundRun> {
    const commit = await this.#git.commitAdding(
      `${PROJECT_LAYOUT.runs}/${runId(id)}/${RUN_FILES.record}`,
    );
    if (commit === null) throw noSuchRun(id);
    return { before: this.#at(`${commit}^`), after: this.#at(commit) };
  }

  async saveFiles(files: readonly ProjectFile[], message: string): Promise<void> {
    const writes = files.map((file) => ({ ...file, path: this.#checkSavable(file.path) }));
    const paths = writes.map((write) => write.path);
    // What each path held before, so a failure puts it back even when git cannot.
    const before = await Promise.all(paths.map((path) => this.#files.read(path)));
    try {
      for (const write of writes) await this.#write(write.path, write.content);
      await this.#git.commit(paths, message);
    } catch (error) {
      await this.#git.unstage(paths);
      for (const [index, path] of paths.entries()) {
        const content = before[index];
        if (content === undefined) await rm(this.#resolve(path), { force: true });
        else await this.#write(path, content);
      }
      throw error;
    }
  }

  /** The Project's committed files at a git revision. */
  #at(revision: string): ProjectReader {
    const git = this.#git;
    const relative = (path: string) => {
      const absolute = this.#resolve(path);
      return absolute === this.root ? "" : forwardSlashes(absolute.slice(this.root.length + 1));
    };
    return createReader({
      read: async (path) =>
        (await git.has(revision, relative(path))) ? git.show(revision, relative(path)) : undefined,
      readBytes: async (path) =>
        (await git.has(revision, relative(path)))
          ? git.showBytes(revision, relative(path))
          : undefined,
      exists: (path) => git.has(revision, relative(path)),
      list: (folder) => git.list(revision, relative(folder)),
    });
  }

  async #write(path: string, content: string | Uint8Array): Promise<void> {
    const absolute = this.#resolve(path);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, content);
  }

  async #nextRunId(): Promise<string> {
    const numbers = (await runIds(this.#files)).map(Number);
    return runId(String(Math.max(0, ...numbers) + 1));
  }

  /** Normalise a Project-relative path a Run may write, refusing anything outside its own files. */
  #checkWritable(path: string): string {
    const normalized = forwardSlashes(normalize(path));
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

  /** Normalise a Project-relative path to save outside a Run, refusing anything outside `SAVED_FOLDERS`. */
  #checkSavable(path: string): string {
    const normalized = forwardSlashes(normalize(path));
    // Exactly as spelled, so a folder never differs from its listing only by case.
    const [top, ...rest] = normalized.split("/");
    if (isAbsolute(path) || rest.length === 0 || !SAVED_FOLDERS.includes(top ?? "")) {
      throw new ProjectError(
        `Only files under ${SAVED_FOLDERS.map((folder) => `${folder}/`).join(", ")} can be saved outside a Run, not "${path}".`,
      );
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
