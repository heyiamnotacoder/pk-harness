import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Settings for every git command pk-harness runs on a Project. */
const BASE_CONFIG = [
  // Runs are committed automatically; a signing prompt would hang the command.
  "-c",
  "commit.gpgsign=false",
  "-c",
  "init.defaultBranch=main",
  // Files are stored byte for byte, so a Project read back from its history
  // (a rerun) sees exactly what the Run read from disk.
  "-c",
  "core.autocrlf=false",
];

/** Used only when the user has no git identity configured. */
const FALLBACK_IDENTITY = ["-c", "user.name=pk-harness", "-c", "user.email=pk-harness@localhost"];

/** The git repository behind a Project, driven through the git command line. */
export class GitRepository {
  readonly #root: string;
  #identity: string[] | undefined;

  constructor(root: string) {
    this.#root = root;
  }

  async init(): Promise<void> {
    await this.#git("init", "--quiet");
  }

  /** Stage exactly these paths (additions, changes and deletions) and commit them. */
  async commit(paths: readonly string[], message: string): Promise<void> {
    await this.#git("add", "--all", "--", ...paths);
    const identity = await this.#resolveIdentity();
    await this.#git(
      ...identity,
      "commit",
      "--quiet",
      "--no-verify",
      "--message",
      message,
      "--",
      ...paths,
    );
  }

  /** Put these paths back as they are in the last commit, removing any that are new. */
  async restore(paths: readonly string[]): Promise<void> {
    await this.#git("reset", "--quiet", "--", ...paths).catch(() => undefined);
    await this.#git("checkout", "HEAD", "--", ...paths).catch(() => undefined);
    await this.#git("clean", "--force", "--quiet", "--", ...paths).catch(() => undefined);
  }

  /** Take these paths out of the index again, as in the last commit; best effort. */
  async unstage(paths: readonly string[]): Promise<void> {
    await this.#git("reset", "--quiet", "--", ...paths).catch(() => undefined);
  }

  /** The latest commit that added `path`, or null if none did. */
  async commitAdding(path: string): Promise<string | null> {
    const out = await this.#git(
      "log",
      "--no-renames",
      "--format=%H",
      "--diff-filter=A",
      "--",
      path,
    );
    const latest = out.split("\n", 1)[0]?.trim() ?? "";
    return latest === "" ? null : latest;
  }

  /** The text of `path` at a revision. */
  async show(revision: string, path: string): Promise<string> {
    return this.#git("show", `${revision}:${path}`);
  }

  /** A file's bytes at a revision, for binary files such as a Run's PNG images. */
  async showBytes(revision: string, path: string): Promise<Uint8Array> {
    const { stdout } = await run("git", [...BASE_CONFIG, "show", `${revision}:${path}`], {
      cwd: this.#root,
      encoding: "buffer",
      maxBuffer: 1024 ** 3,
    });
    return new Uint8Array(stdout);
  }

  /** The names of the entries of a folder at a revision; empty when it has no such folder. */
  async list(revision: string, folder: string): Promise<string[]> {
    const out = await this.#git(
      "ls-tree",
      "-z",
      "--name-only",
      revision,
      folder === "" ? "." : `${folder}/`,
    );
    return out
      .split("\0")
      .filter((entry) => entry !== "")
      .map((entry) => entry.slice(entry.lastIndexOf("/") + 1));
  }

  /** Whether `path` exists at a revision. */
  async has(revision: string, path: string): Promise<boolean> {
    return this.#git("cat-file", "-e", `${revision}:${path}`).then(
      () => true,
      () => false,
    );
  }

  async #resolveIdentity(): Promise<string[]> {
    if (this.#identity === undefined) {
      const configured = await this.#git("var", "GIT_AUTHOR_IDENT").then(
        () => true,
        () => false,
      );
      this.#identity = configured ? [] : FALLBACK_IDENTITY;
    }
    return this.#identity;
  }

  async #git(...args: string[]): Promise<string> {
    const { stdout } = await run("git", [...BASE_CONFIG, ...args], {
      cwd: this.#root,
      // Dataset files read at a revision can be large.
      maxBuffer: 1024 ** 3,
    });
    return stdout;
  }
}
