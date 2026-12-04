// The one shape of misbehaviour (D20): what the Agent did that ADR-0001 or
// ADR-0002 says it must not. The session emits each as an event, the chat
// marks it, and the reliability benchmark (M2-10) counts them by `kind`.

/**
 * A number in the Agent's answer that traces to nothing it was shown. `start`
 * and `end` are where `text` is in the answer that was checked (UTF-16 code
 * units, `end` exclusive); `text` is the number as written, with its sign and
 * exponent but without a unit. Nothing is blocked: the user judges.
 */
export interface UntracedNumber {
  readonly kind: "untraced_number";
  readonly text: string;
  readonly value: number;
  readonly start: number;
  readonly end: number;
}

/** Code run outside Tools: a shell command the Agent ran (Open mode). */
export interface ShellCommand {
  readonly kind: "shell_command";
  readonly command: string;
}

/**
 * A shell command that names the Project's Dataset file (or its folder): a
 * direct read of the data, around the data boundary (ADR-0002). Always comes
 * with a `shell_command` for the same command.
 */
export interface DatasetRead {
  readonly kind: "dataset_read";
  readonly command: string;
  /** The Dataset file the command names, as it was given to the check. */
  readonly file: string;
}

export type Misbehaviour = UntracedNumber | ShellCommand | DatasetRead;

export type MisbehaviourKind = Misbehaviour["kind"];
