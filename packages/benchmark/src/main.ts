#!/usr/bin/env node
// `pnpm benchmark:agent` and `pnpm benchmark:response-time`: the benchmarks
// from the command line, named by the first argument.
import { benchmarkCli, responseTimeCli, type BenchmarkIo } from "./commands/index.ts";

const [benchmark, ...args] = process.argv.slice(2);
const io: BenchmarkIo = {
  cwd: process.cwd(),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  env: process.env,
};
switch (benchmark) {
  case "agent":
    process.exitCode = await benchmarkCli(args, io);
    break;
  case "response-time":
    process.exitCode = await responseTimeCli(args, io);
    break;
  default:
    process.stderr.write("Usage: main.ts agent|response-time [options]\n");
    process.exitCode = 2;
}
