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
  /** The Current Model, models/current.json, written by each selection (D14). */
  models: "models",
  /** Reports, one per reported Run, with their figures. */
  reports: "reports",
  /** The Agent sessions' transcripts (D33): files saved outside Runs. */
  transcripts: "transcripts",
} as const;

/** The folders whose files are saved and committed outside Runs, with `Project.saveFiles`. */
export const SAVED_FOLDERS: readonly string[] = [PROJECT_LAYOUT.transcripts];

export class ProjectError extends Error {
  override readonly name: string = "ProjectError";
}

export class ProjectNotFoundError extends ProjectError {
  override readonly name = "ProjectNotFoundError";
}
