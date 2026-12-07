/**
 * The Published Model library: a folder of drugs, each `<drug>/drug.json`
 * with its Published Models `<drug>/<id>.json` (format 1). Read whole and
 * checked, so one read shows every problem; a Published Model that fails is
 * not shipped. The fingerprint names exactly the files read, so a Run says
 * which library it used.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { z } from "zod";
import { modelProblems, publishedModel, type PublishedModel } from "./model.ts";
import { drugFile, publishedModelFile, type DrugFile } from "./schema.ts";

/** The library shipped with pk-harness: `library/` at the repository's root. */
export const LIBRARY_FOLDER = fileURLToPath(new URL("../../../../../library/", import.meta.url));

/** The library could not be read; `problems` names the file of each. */
export class LibraryError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(
      problems.length === 1
        ? `The Published Model library is malformed: ${problems[0] ?? ""}`
        : `The Published Model library is malformed:\n${problems.map((p) => `- ${p}`).join("\n")}`,
    );
    this.name = "LibraryError";
    this.problems = problems;
  }
}

export interface LibraryDrug extends DrugFile {
  readonly models: readonly PublishedModel[];
}

export interface Library {
  readonly drugs: readonly LibraryDrug[];
  /** SHA-256 of every file read, with its path. */
  readonly fingerprint: string;
  drug(name: string): LibraryDrug | undefined;
}

const DRUG_FILE = "drug.json";

function issues(file: string, error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.length === 0 ? "" : ` (${issue.path.join(".")})`;
    return `${file}${path}: ${issue.message}`;
  });
}

async function readJson(path: string, file: string, problems: string[]): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (error) {
    problems.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

async function folders(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

/**
 * Read and check every drug and Published Model in `folder`. Fails with a
 * `LibraryError` listing every problem by file.
 */
export async function loadLibrary(folder: string = LIBRARY_FOLDER): Promise<Library> {
  const problems: string[] = [];
  const hash = createHash("sha256");
  const drugs: LibraryDrug[] = [];
  const ids = new Map<string, string>();

  for (const name of await folders(folder)) {
    const files = (await readdir(join(folder, name))).filter((f) => f.endsWith(".json")).sort();
    const read = async (file: string): Promise<unknown> => {
      const path = join(folder, name, file);
      const shown = `${name}/${file}`;
      hash.update(`${shown}\n`);
      hash.update(await readFile(path).catch(() => Buffer.from("")));
      return readJson(path, shown, problems);
    };
    if (!files.includes(DRUG_FILE)) {
      problems.push(`${name}/: no ${DRUG_FILE}.`);
      continue;
    }
    const drugParsed = drugFile.safeParse(await read(DRUG_FILE));
    if (!drugParsed.success) problems.push(...issues(`${name}/${DRUG_FILE}`, drugParsed.error));
    else if (drugParsed.data.drug !== name) {
      problems.push(
        `${name}/${DRUG_FILE}: drug is "${drugParsed.data.drug}" but the folder is ${name}.`,
      );
    }

    const models: PublishedModel[] = [];
    for (const file of files.filter((f) => f !== DRUG_FILE)) {
      const shown = `${name}/${file}`;
      const parsed = publishedModelFile.safeParse(await read(file));
      if (!parsed.success) {
        problems.push(...issues(shown, parsed.error));
        continue;
      }
      const model = parsed.data;
      const expectedId = file.slice(0, -".json".length);
      const fileProblems = modelProblems(model);
      if (model.id !== expectedId)
        fileProblems.push(`id is "${model.id}" but the file is ${file}.`);
      if (model.drug !== name)
        fileProblems.push(`drug is "${model.drug}" but the folder is ${name}.`);
      const earlier = ids.get(model.id);
      if (earlier !== undefined) fileProblems.push(`id "${model.id}" is also used by ${earlier}.`);
      ids.set(model.id, shown);
      if (fileProblems.length > 0) problems.push(...fileProblems.map((p) => `${shown}: ${p}`));
      else models.push(publishedModel(model));
    }
    if (drugParsed.success) drugs.push({ ...drugParsed.data, models });
  }
  if (problems.length > 0) throw new LibraryError(problems);
  return {
    drugs,
    fingerprint: hash.digest("hex"),
    drug: (name) => drugs.find((d) => d.drug === name),
  };
}
