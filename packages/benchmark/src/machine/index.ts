// The machine module: where a benchmark ran (machine, operating system, Node)
// with the R it ran, and the repository commit it ran from, recorded in every
// results file.
export {
  environment,
  environmentSchema,
  repositoryCommit,
  rVersionsSchema,
  type Environment,
} from "./lib/environment.ts";
export { describeSetup, runHeading, type RecordedVersions } from "./lib/describe.ts";
