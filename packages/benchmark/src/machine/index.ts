// The machine module: where a benchmark ran (machine, operating system, Node)
// and the repository commit it ran from, recorded in every results file.
export {
  environment,
  environmentSchema,
  repositoryCommit,
  type Environment,
} from "./lib/environment.ts";
