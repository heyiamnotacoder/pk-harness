#!/usr/bin/env node
// `pnpm benchmark:agent`: the Agent reliability benchmark from the command line.
import { benchmarkCli } from "./commands/index.ts";

process.exitCode = await benchmarkCli(process.argv.slice(2), {
  cwd: process.cwd(),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  env: process.env,
});
