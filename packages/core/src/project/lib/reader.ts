import { PROJECT_LAYOUT, ProjectError } from "./layout.ts";
import { runRecordSchema, type RunRecord } from "./run-record.ts";

/** Reading a Project, as it is now or as it was at some point in its history. */
export interface ProjectReader {
  /** Read a Project file by Project-relative path. */
  readText(path: string): Promise<string>;
  /** Read a Project file's bytes, such as a Run's PNG image, by Project-relative path. */
  readBytes(path: string): Promise<Uint8Array>;
  exists(path: string): Promise<boolean>;
  /** The names of the entries of a Project folder, sorted; empty when there is no such folder. */
  listFiles(folder: string): Promise<string[]>;
  /** Every Run, oldest first. */
  listRuns(): Promise<RunRecord[]>;
  /** One Run, by its id with or without leading zeros ("0003" or "3"). */
  readRun(id: string): Promise<RunRecord>;
}

/** Where a reader's files come from: the Project's folder, or its git history. */
export interface FileSource {
  /** The file's text, or undefined when there is no such file. */
  read(path: string): Promise<string | undefined>;
  /** The file's bytes, or undefined when there is no such file. */
  readBytes(path: string): Promise<Uint8Array | undefined>;
  exists(path: string): Promise<boolean>;
  /** The names of the entries of a folder; empty when there is no such folder. */
  list(folder: string): Promise<string[]>;
}

/** The files in a Run's own folder. */
export const RUN_FILES = { record: "run.json", script: "reproduce.R" } as const;

/** A Run id in its stored form: digits, padded to four ("3" becomes "0003"). */
export function runId(id: string): string {
  if (!/^\d+$/.test(id)) throw new ProjectError(`"${id}" is not a Run id: Run ids are numbers.`);
  return id.padStart(4, "0");
}

/** The ids of the Runs in a source, as stored, in no particular order. */
export async function runIds(source: FileSource): Promise<string[]> {
  return (await source.list(PROJECT_LAYOUT.runs)).filter((entry) => /^\d+$/.test(entry));
}

export function noSuchRun(id: string): ProjectError {
  return new ProjectError(`There is no Run ${runId(id)} in this Project.`);
}

/** A reader over a source. A missing file is the same error now and at any revision. */
export function createReader(source: FileSource): ProjectReader {
  const reader: ProjectReader = {
    async readText(path) {
      const text = await source.read(path);
      if (text === undefined) throw new ProjectError(`The Project has no file "${path}".`);
      return text;
    },
    async readBytes(path) {
      const bytes = await source.readBytes(path);
      if (bytes === undefined) throw new ProjectError(`The Project has no file "${path}".`);
      return bytes;
    },
    exists: (path) => source.exists(path),
    async listFiles(folder) {
      return (await source.list(folder)).sort();
    },
    async listRuns() {
      const ids = (await runIds(source)).sort((a, b) => Number(a) - Number(b));
      return Promise.all(ids.map((id) => reader.readRun(id)));
    },
    async readRun(id) {
      const path = `${PROJECT_LAYOUT.runs}/${runId(id)}/${RUN_FILES.record}`;
      const text = await source.read(path);
      if (text === undefined) throw noSuchRun(id);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new ProjectError(`${path} is not valid JSON.`);
      }
      const parsed = runRecordSchema.safeParse(json);
      if (!parsed.success) throw new ProjectError(`${path} is not a valid Run record.`);
      return parsed.data;
    },
  };
  return reader;
}
