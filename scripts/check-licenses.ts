// ADR-0006: nothing GPL, AGPL or LGPL may ship with the Apache-2.0 TypeScript side.
// Checks every production dependency (direct and transitive) that pnpm installed.
import { execFileSync } from "node:child_process";

type LicenseReport = Record<string, { name: string; versions: string[] }[]>;

const output = execFileSync("pnpm", ["licenses", "list", "--prod", "--json"], {
  encoding: "utf8",
});
// pnpm prints a plain sentence instead of JSON when there are no production dependencies.
const report = (output.trimStart().startsWith("{") ? JSON.parse(output) : {}) as LicenseReport;

const copyleft = Object.entries(report)
  .filter(([license]) => /GPL/i.test(license))
  .flatMap(([license, packages]) =>
    packages.map((p) => `${p.name}@${p.versions.join(",")} (${license})`),
  );

if (copyleft.length > 0) {
  process.stderr.write(
    `GPL-family production dependencies (ADR-0006):\n  ${copyleft.join("\n  ")}\n`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write("No GPL-family production dependencies.\n");
}
