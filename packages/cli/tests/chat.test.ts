// Smoke tests of `pkh` opening the chat: the real program in a pseudo-terminal.
// What the chat shows and does is tested with Ink's test renderer in src/chat.
import { execFile, spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { initProject } from "@pkh/core";
import { expect, test } from "vitest";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const pkhCommand = [process.execPath, "--conditions=@pkh/source", main];

test("pkh outside a Project says how to create one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pkh-chat-outside-"));
  const result = await new Promise<{ code: number; stderr: string }>((resolve) => {
    execFile(pkhCommand[0] ?? "", pkhCommand.slice(1), { cwd: dir }, (error, _stdout, stderr) => {
      resolve({ code: typeof error?.code === "number" ? error.code : 0, stderr });
    });
  });
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/is not inside a pk-harness Project. Run `pkh init`/);
});

test("pkh --resume names a transcript the Project does not have, before connecting", async () => {
  const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-chat-resume-")));
  for (const [name, message] of [
    ["20261205-110000-abcd", /There is no transcript 20261205-110000-abcd in this Project/],
    ["last", /This Project has no transcript to resume yet/],
  ] as const) {
    const result = await new Promise<{ code: number; stderr: string }>((resolve) => {
      execFile(
        pkhCommand[0] ?? "",
        [...pkhCommand.slice(1), "--resume", name],
        { cwd: project.root },
        (error, _stdout, stderr) => {
          resolve({ code: typeof error?.code === "number" ? error.code : 0, stderr });
        },
      );
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(message);
  }
});

/**
 * Runs a command in a pseudo-terminal with Python's `pty` module, which works
 * the same on Linux and macOS (unlike `script`, whose BSD version waits for a
 * terminal on stdin). Exits with the command's exit code.
 */
const IN_PSEUDO_TERMINAL =
  "import os, pty, sys; sys.exit(os.waitstatus_to_exitcode(pty.spawn(sys.argv[1:])))";

// Windows has no pseudo-terminals for Python's `pty`.
test.skipIf(process.platform === "win32")(
  "pkh opens the chat with the user's prices, remembers the language model and exits on /exit",
  async () => {
    const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-chat-")));
    const config = await mkdtemp(join(tmpdir(), "pkh-chat-config-"));
    const settingsFile = join(config, "pk-harness", "settings.json");
    await mkdir(join(config, "pk-harness"));
    const prices = {
      ollama: { "qwen3:8b": { input: 0.5, output: 1.5, cacheRead: 0, cacheWrite: 0 } },
    };
    await writeFile(settingsFile, JSON.stringify({ version: 1, prices }));

    const args = [...pkhCommand, "--provider", "ollama", "--language-model", "qwen3:8b"];
    const child = spawn("python3", ["-c", IN_PSEUDO_TERMINAL, ...args], {
      cwd: project.root,
      env: { ...process.env, XDG_CONFIG_HOME: config },
      // Its own process group, so a failed test can stop pkh as well as Python.
      detached: true,
    });
    let screen = "";
    child.stdout.on("data", (chunk: Buffer) => (screen += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (screen += chunk.toString()));
    const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));

    try {
      await until(
        () => screen.includes("Enter sends"),
        () => screen,
      );
      expect(screen).toContain("qwen3:8b (ollama)");
      expect(screen).toMatch(/weak at tool use/);
      expect(screen).toContain("$0.50 in · $1.50 out per million tokens");

      for (const key of ["/", "e", "x", "i", "t", "\r"]) {
        child.stdin.write(key);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(await exited).toBe(0);
    } finally {
      if (child.exitCode === null && child.pid !== undefined) process.kill(-child.pid);
    }

    expect(JSON.parse(await readFile(settingsFile, "utf8"))).toEqual({
      version: 1,
      prices,
      connection: { provider: "openai-compatible", service: "ollama", languageModel: "qwen3:8b" },
    });
  },
  30_000,
);

async function until(condition: () => boolean, screen: () => string, timeout = 20_000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error(`The chat did not open:\n${screen()}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
