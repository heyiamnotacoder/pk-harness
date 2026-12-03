/** Software versions a Run was produced with. */
export interface RunVersions {
  readonly pkh: string;
  /** Null when the Tool did not use R. */
  readonly r: {
    readonly version: string;
    readonly packages: Readonly<Record<string, string>>;
  } | null;
}

/** A Run as the caller describes it, before the Project gives it an id. */
export interface RunDraft {
  readonly tool: { readonly name: string; readonly version: string };
  readonly status: "succeeded" | "failed";
  /** One line for people: the Run's commit message and listing. */
  readonly summary: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  /** The validated input the Tool ran with. */
  readonly input: unknown;
  /** The Tool's output, when it succeeded. */
  readonly output?: unknown;
  /** Why the Tool failed, when it did. */
  readonly error?: { readonly message: string };
  readonly versions: RunVersions;
  /** Fingerprint of the Dataset the Run read, if any. */
  readonly datasetFingerprint: string | null;
}

/** One recorded execution of a Tool: stored as runs/<id>/run.json and committed. */
export interface RunRecord extends RunDraft {
  /** Sequential within the Project: "0001", "0002", ... */
  readonly id: string;
  /** Project-relative paths of the files the Run wrote, besides its record. */
  readonly files: readonly string[];
}

/** A file a Run writes into the Project, by Project-relative path. */
export interface ProjectFile {
  readonly path: string;
  readonly content: string;
}
