// `pkh import` in process, with a scripted terminal: suggested mappings are
// confirmed or corrected interactively, shown as options when nobody can
// answer, and a mapping file gives the same import without questions.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, parseImportMapping, type Project } from "@pkh/core";
import { beforeEach, expect, test } from "vitest";
import { runCli, type CliIo } from "../index.ts";

const TABLE = `Time (h),Conc (mg/L)
0.5,4.8
1,7.6
2,9.0
`;

let project: Project;
let file: string;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-cli-import-")));
  file = join(await mkdtemp(join(tmpdir(), "pkh-cli-import-src-")), "levels.csv");
  await writeFile(file, TABLE);
});

/** A terminal that answers each question in turn and records what was shown. */
function terminal(answers: readonly string[] | null) {
  const questions: string[] = [];
  let out = "";
  let err = "";
  const queue = [...(answers ?? [])];
  const answer = (question: string) => {
    questions.push(question);
    const next = queue.shift();
    if (next === undefined) throw new Error(`unexpected question: ${question}`);
    return Promise.resolve(next);
  };
  const io: CliIo = {
    cwd: project.root,
    stdout: (text) => (out += text),
    stderr: (text) => (err += text),
    ...(answers === null
      ? {}
      : { ask: answer, confirm: async (q: string) => /^y/i.test(await answer(q)) }),
  };
  return { io, questions, out: () => out, err: () => err };
}

const DOSE = [
  "--origin",
  "public",
  "--dose",
  "100",
  "--unit",
  "AMT=mg",
  "--route",
  "extravascular",
];

test("suggested columns are confirmed one by one, then the import is confirmed", async () => {
  const t = terminal(["", "y", "y"]);
  const code = await runCli(["import", file, ...DOSE], t.io);
  expect(t.err()).toBe("");
  expect(code).toBe(0);
  expect(t.questions).toEqual([
    "TIME is column Time (h), in h? [Y/n or another column] ",
    "DV is column Conc (mg/L), in mg/L? [Y/n or another column] ",
    "\nWrite this de-identified Dataset to the Project? [y/N] ",
  ]);
  expect(parseImportMapping(await project.readText("dataset/mapping.json"))).toMatchObject({
    mapping: { TIME: "Time (h)", DV: "Conc (mg/L)" },
    units: { TIME: "h", DV: "mg/L", AMT: "mg" },
  });
  expect(t.out()).toContain("Mapping saved in dataset/mapping.json");
});

test("a suggestion can be corrected to another column; an answer that is not a column is asked again", async () => {
  await writeFile(file, "Time (h),Cp,Conc (mg/L)\n0.5,4.8,4.8\n1,7.6,7.6\n");
  const t = terminal(["", "Kp", "Cp"]);
  expect(await runCli(["import", file, ...DOSE, "--unit", "DV=mg/L"], t.io)).toBe(1);
  expect(t.questions[2]).toBe(
    'There is no column "Kp" (columns: Time (h), Cp, Conc (mg/L)). DV is column Conc (mg/L)? [Y/n or another column] ',
  );
  // DV now comes from Cp, so the unused column is a covariate, which needs a unit or --drop.
  expect(t.out()).toMatch(/Column Conc \(mg\/L\) needs a unit/);
  expect(t.err()).toMatch(/Nothing was written/);
});

test("without a terminal, suggestions are shown as the options that would apply them", async () => {
  const t = terminal(null);
  expect(await runCli(["import", file, ...DOSE], t.io)).toBe(1);
  expect(t.out()).toContain(
    "Suggested mapping, not applied: --map 'TIME=Time (h)' --unit TIME=h --map 'DV=Conc (mg/L)' --unit DV=mg/L",
  );
  expect(await project.exists("dataset/dataset.csv")).toBe(false);
});

test("a mapping file gives the same import without questions; options on the command line win", async () => {
  const mappingFile = join(project.root, "..", "mapping.json");
  await writeFile(
    mappingFile,
    JSON.stringify({
      mapping: { TIME: "Time (h)", DV: "Conc (mg/L)" },
      units: { TIME: "h", DV: "mg/L", AMT: "ug" },
      dose: { amount: 5 },
    }),
  );
  const t = terminal(null);
  const code = await runCli(
    [
      "import",
      file,
      "--origin",
      "public",
      "--mapping-file",
      mappingFile,
      "--unit",
      "AMT=mg",
      "--yes",
    ],
    t.io,
  );
  expect(t.err()).toBe("");
  expect(code).toBe(0);
  expect(JSON.parse(await project.readText("dataset/mapping.json"))).toEqual({
    format: 1,
    mapping: { TIME: "Time (h)", DV: "Conc (mg/L)" },
    units: { TIME: "h", DV: "mg/L", AMT: "mg" },
    dose: { amount: 5, time: 0 },
  });

  await writeFile(mappingFile, '{"mapping": {"DV": 3}}');
  const bad = terminal(null);
  expect(
    await runCli(["import", file, "--origin", "public", "--mapping-file", mappingFile], bad.io),
  ).toBe(1);
  expect(bad.err()).toMatch(/^Invalid mapping file:\n[\s\S]*mapping\.DV/);
  expect(await readFile(mappingFile, "utf8")).toContain("DV");
});
