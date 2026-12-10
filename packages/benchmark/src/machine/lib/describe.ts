// Where and with what a results file ran, in words, as every summary and the
// validation report print it.
import type { z } from "zod";
import type { Environment, rVersionsSchema } from "./environment.ts";

/** The versions every results file records, besides its Tool's. */
export interface RecordedVersions {
  readonly pkh: string;
  readonly commit: string | null;
  readonly r: z.output<typeof rVersionsSchema>;
}

/** "2026-12-09 19:28 UTC: linux 6.18 x64" */
export function runHeading(startedAt: string, environment: Environment): string {
  const { os, machine } = environment;
  return `${startedAt.slice(0, 16).replace("T", " ")} UTC: ${os.platform} ${os.release} ${machine.arch}`;
}

/**
 * "Intel ..., 4 CPUs, 16 GiB. pk-harness 0.1.0 (abc), nca 0.6.0, R 4.6.2,
 * PKNCA 0.12.1, ..., Node v22." `tools` name the Tools' versions, such as
 * "nca 0.6.0".
 */
export function describeSetup(
  environment: Environment,
  versions: RecordedVersions,
  tools: readonly string[],
): string {
  const { machine, node } = environment;
  const software = [
    `pk-harness ${versions.pkh}${versions.commit === null ? "" : ` (${versions.commit})`}`,
    ...tools,
    ...(versions.r === null
      ? []
      : [
          `R ${versions.r.version}`,
          ...Object.entries(versions.r.packages).map(([name, version]) => `${name} ${version}`),
        ]),
    `Node ${node}`,
  ];
  return `${machine.cpu}, ${String(machine.cpus)} CPUs, ${String(machine.memoryGiB)} GiB. ${software.join(", ")}.`;
}
