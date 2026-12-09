// Finding pk-harness's own files from the running code (V1-1): the same rule
// from the repository's sources and from the installed npm package.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { findInstallation, installation } from "../index.ts";

const repository = fileURLToPath(new URL("../../../../../", import.meta.url));

test("from the repository's sources, is the repository with r/ as the engine", () => {
  const found = installation();
  expect(join(found.root, "/")).toBe(repository);
  expect(found.library).toBe(join(repository, "library"));
  expect(found.playbooks).toBe(join(repository, "playbooks"));
  expect(found.engine).toBe(join(repository, "r"));
});

test("in an installed package, is the package above the bundle, past other packages, with engine/", async () => {
  const root = await mkdtemp(join(tmpdir(), "pkh-installation-"));
  const pkg = join(root, "node_modules", "pk-harness");
  await mkdir(join(pkg, "dist", "inner"), { recursive: true });
  await mkdir(join(pkg, "engine"));
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "someone-else" }));
  await writeFile(join(pkg, "package.json"), JSON.stringify({ name: "pk-harness" }));
  await writeFile(join(pkg, "dist", "package.json"), JSON.stringify({ type: "module" }));

  const found = findInstallation(join(pkg, "dist", "inner", "pkh.js"));
  expect(found).toEqual({
    root: pkg,
    library: join(pkg, "library"),
    playbooks: join(pkg, "playbooks"),
    engine: join(pkg, "engine"),
  });
});

test("names where it looked when no pk-harness package is above", async () => {
  const root = await mkdtemp(join(tmpdir(), "pkh-installation-"));
  expect(() => findInstallation(join(root, "pkh.js"))).toThrow(
    /No pk-harness installation holds .*pkh\.js/,
  );
});
