#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { runCli } from "./commands/index.ts";

/** Ask on the terminal; only offered when someone is there to answer. */
async function confirm(question: string): Promise<boolean> {
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await readline.question(question)).trim());
  } finally {
    readline.close();
  }
}

process.exitCode = await runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  ...(process.stdin.isTTY && process.stdout.isTTY ? { confirm } : {}),
});
