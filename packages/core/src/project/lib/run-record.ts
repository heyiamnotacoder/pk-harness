import { z } from "zod";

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
  /**
   * Project-relative path of the standalone R script that reproduces the
   * Run's R results without pk-harness, or null when the Run has none (it did
   * not use R, or it failed).
   */
  readonly script: string | null;
  /**
   * Project-relative paths of the Run's own files, kept in its folder beside
   * its record: what a Tool keeps of a Run besides its output, such as a
   * fitted Model's engine object (empty for most Tools).
   */
  readonly runFiles: readonly string[];
}

/** A file kept in a Run's own folder, by its plain file name: text, or bytes such as a PNG image. */
export interface RunFile {
  readonly name: string;
  readonly content: string | Uint8Array;
}

/** A file a Run writes into the Project, by Project-relative path. */
export interface ProjectFile {
  readonly path: string;
  readonly content: string;
}

/** Reading a run.json back. Records from before standalone scripts have none. */
export const runRecordSchema: z.ZodType<RunRecord> = z
  .object({
    id: z.string(),
    tool: z.object({ name: z.string(), version: z.string() }),
    status: z.enum(["succeeded", "failed"]),
    summary: z.string(),
    startedAt: z.string(),
    finishedAt: z.string(),
    input: z.unknown(),
    output: z.unknown().optional(),
    error: z.object({ message: z.string() }).optional(),
    versions: z.object({
      pkh: z.string(),
      r: z.object({ version: z.string(), packages: z.record(z.string(), z.string()) }).nullable(),
    }),
    datasetFingerprint: z.string().nullable(),
    files: z.array(z.string()),
    script: z.string().nullable().default(null),
    runFiles: z.array(z.string()).default([]),
  })
  .transform(({ output, error, ...rest }) => ({
    ...rest,
    ...(output === undefined ? {} : { output }),
    ...(error === undefined ? {} : { error }),
  }));
