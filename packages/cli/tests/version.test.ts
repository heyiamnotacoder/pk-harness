import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { pkhVersion } from "@pkh/core";
import { expect, test } from "vitest";

const run = promisify(execFile);
const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));

// Smoke test: the real `pkh` entry point starts and is wired to @pkh/core.
test("pkh --version prints the core version", async () => {
  const { stdout } = await run(process.execPath, ["--conditions=@pkh/source", main, "--version"]);
  expect(stdout.trim()).toBe(pkhVersion);
});
