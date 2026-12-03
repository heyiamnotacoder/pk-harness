#!/usr/bin/env node
import { pkhVersion } from "@pkh/core";

const args = process.argv.slice(2);

if (args.includes("--version") || args.includes("-v")) {
  process.stdout.write(`${pkhVersion}\n`);
} else {
  process.stderr.write(`pkh ${pkhVersion}: no commands yet.\n`);
  process.exitCode = 1;
}
