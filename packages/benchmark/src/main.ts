#!/usr/bin/env node
// `pnpm benchmark:agent`, `pnpm benchmark:response-time`, `pnpm benchmark:poppk` and
// `pnpm benchmark:dosing`: the benchmarks
// from the command line, named by the first argument.
import {
  benchmarkCli,
  dosingCli,
  popPkCli,
  responseTimeCli,
  type BenchmarkIo,
} from "./commands/index.ts";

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
  case "poppk":
    process.exitCode = await popPkCli(args, io);
    break;
  case "dosing":
    process.exitCode = await dosingCli(args, io);
    break;
  default:
    process.stderr.write("Usage: main.ts agent|response-time|poppk|dosing [options]\n");
    process.exitCode = 2;
}
