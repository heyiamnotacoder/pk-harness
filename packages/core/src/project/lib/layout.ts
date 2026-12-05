/** Where things live inside a Project folder. */
export const PROJECT_LAYOUT = {
  /** Marks a folder as a Project. */
  marker: "pkh-project.json",
  /** The Project's Dataset. */
  dataset: "dataset",
  /** One folder per Run, holding run.json and, for Runs that used R, reproduce.R. */
  runs: "runs",
  /** The latest Dataset Profile's plots. */
  profile: "profile",
  /** Reports, one per reported Run, with their figures. */
  reports: "reports",
} as const;

export class ProjectError extends Error {
  override readonly name: string = "ProjectError";
}

export class ProjectNotFoundError extends ProjectError {
  override readonly name = "ProjectNotFoundError";
}
