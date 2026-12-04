// Reading Playbooks from a folder: the catalogue, full text on demand, and
// clear reports of malformed front matter (D24).
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { loadPlaybooks, PlaybookError } from "../index.ts";

async function folderWith(files: Record<string, string>): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "pkh-playbooks-"));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(folder, name), content);
  }
  return folder;
}

const playbook = (name: string, body = `# ${name}\n\nDo the work.\n`) =>
  `---\nname: ${name}\ndescription: How to do ${name}.\nversion: 1.0.0\n---\n${body}`;

describe("a Playbook folder", () => {
  test("gives the catalogue by name, and each Playbook's full text on demand", async () => {
    const folder = await folderWith({
      "nca.md": playbook("nca", "# NCA\n\nCheck the Dataset first.\n"),
      "model-building.md": playbook("model-building"),
      "README.md": "# Playbooks\n\nNot a Playbook.\n",
      "notes.txt": "Not markdown.",
    });

    const playbooks = await loadPlaybooks(folder);

    expect(playbooks.catalogue).toEqual([
      { name: "model-building", description: "How to do model-building.", version: "1.0.0" },
      { name: "nca", description: "How to do nca.", version: "1.0.0" },
    ]);
    expect(playbooks.get("nca")).toEqual({
      name: "nca",
      description: "How to do nca.",
      version: "1.0.0",
      text: "# NCA\n\nCheck the Dataset first.\n",
    });
    expect(playbooks.get("unknown")).toBeUndefined();
  });

  test("reads quoted values and Windows line endings", async () => {
    const folder = await folderWith({
      "nca.md": `---\r\nname: "nca"\r\ndescription: 'NCA: single dose.'\r\nversion: 2.1.0\r\n---\r\nBody.\r\n`,
    });

    const nca = (await loadPlaybooks(folder)).get("nca");

    expect(nca).toEqual({
      name: "nca",
      description: "NCA: single dose.",
      version: "2.1.0",
      text: "Body.\n",
    });
  });

  test("is an error when it does not exist", async () => {
    const missing = join(await folderWith({}), "missing");
    await expect(loadPlaybooks(missing)).rejects.toThrow(/Playbook folder .*missing.* does not exist/);
  });
});

describe("malformed front matter", () => {
  const cases: [string, string, RegExp][] = [
    ["no front matter", "# NCA\n", /nca\.md: .*start with front matter/],
    ["no closing line", "---\nname: nca\n", /nca\.md: .*front matter .*never closed/],
    [
      "a line that is not key: value",
      "---\nname nca\n---\nBody\n",
      /nca\.md, line 2: .*"key: value"/,
    ],
    [
      "an unknown key",
      "---\nname: nca\ndescription: d\nversion: 1.0.0\ntitel: NCA\n---\nBody\n",
      /nca\.md, line 5: unknown key "titel".*name, description, version/,
    ],
    [
      "a key given twice",
      "---\nname: nca\nname: nca\ndescription: d\nversion: 1.0.0\n---\nBody\n",
      /nca\.md, line 3: "name" is given twice/,
    ],
    [
      "a missing key",
      "---\nname: nca\nversion: 1.0.0\n---\nBody\n",
      /nca\.md: .*no description/,
    ],
    [
      "an empty value",
      "---\nname: nca\ndescription:\nversion: 1.0.0\n---\nBody\n",
      /nca\.md, line 3: "description" is empty/,
    ],
    [
      "a version that is not major.minor.patch",
      "---\nname: nca\ndescription: d\nversion: v1\n---\nBody\n",
      /nca\.md, line 4: .*version "v1".*such as 1\.0\.0/,
    ],
    [
      "a name that differs from the file name",
      "---\nname: pop-pk\ndescription: d\nversion: 1.0.0\n---\nBody\n",
      /nca\.md, line 2: .*name "pop-pk".*file name/,
    ],
    [
      "no text after the front matter",
      "---\nname: nca\ndescription: d\nversion: 1.0.0\n---\n\n",
      /nca\.md: .*no text after its front matter/,
    ],
  ];

  test.each(cases)("is reported clearly: %s", async (_case, content, message) => {
    const folder = await folderWith({ "nca.md": content });

    const error = await loadPlaybooks(folder).catch((error: unknown) => error);

    expect(error).toBeInstanceOf(PlaybookError);
    expect((error as PlaybookError).message).toMatch(message);
  });

  test("reports every problem in every file at once", async () => {
    const folder = await folderWith({
      "nca.md": "---\nname: nca\nversion: one\n---\nBody\n",
      "simulation.md": "# Simulation\n",
      "model-building.md": playbook("model-building"),
    });

    const error = await loadPlaybooks(folder).catch((error: unknown) => error);

    expect(error).toBeInstanceOf(PlaybookError);
    expect((error as PlaybookError).problems).toEqual([
      expect.stringMatching(/^nca\.md, line 3: /),
      expect.stringMatching(/^nca\.md: .*no description/),
      expect.stringMatching(/^simulation\.md: /),
    ]);
  });

  test("rejects a file name that is not a Playbook name", async () => {
    const folder = await folderWith({ "Pop PK.md": playbook("Pop PK") });
    await expect(loadPlaybooks(folder)).rejects.toThrow(
      /Pop PK\.md: .*lowercase letters, digits and hyphens/,
    );
  });
});
