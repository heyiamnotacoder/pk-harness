#!/usr/bin/env node
// `pnpm benchmark:agent`, `pnpm benchmark:response-time`, `pnpm benchmark:poppk`,
// `pnpm benchmark:dosing`, `pnpm benchmark:nca` and `pnpm benchmark:validation`: the benchmarks
// from the command line, named by the first argument.
import {
  benchmarkCli,
  dosingCli,
  ncaCli,
  popPkCli,
  responseTimeCli,
  validationCli,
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
  case "nca":
    process.exitCode = await ncaCli(args, io);
    break;
  case "validation":
    process.exitCode = await validationCli(args, io);
    break;
  default:
    process.stderr.write(
      "Usage: main.ts agent|response-time|poppk|dosing|nca|validation [options]\n",
    );
    process.exitCode = 2;
}
