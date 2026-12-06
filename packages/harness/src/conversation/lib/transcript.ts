// Transcripts (D33): each session's conversation saved to its Project as JSON
// Lines, committed at each turn's end, at each compaction and when it closes.
import { randomBytes } from "node:crypto";
import { PROJECT_LAYOUT, type Project, type ProjectReader } from "@pkh/core";
import { z } from "zod";
import type { PlaybookRead } from "../../playbooks/index.ts";
import { PERMISSION_MODES, type PermissionMode } from "../../policy/index.ts";
import type {
  CredentialKind,
  Message,
  NativeContent,
  ProviderKind,
  ToolResult,
  ToolResultsMessage,
  Usage,
} from "../../providers/index.ts";

const FOLDER = PROJECT_LAYOUT.transcripts;
type NativeFormat = NativeContent["format"];
const EXTENSION = ".jsonl";
/** The version of the record format below; bumped when a reader of older files would misread newer ones. */
export const TRANSCRIPT_FORMAT = 1;

/** What a transcript's first record says the session ran with. */
export interface TranscriptHeader {
  readonly provider: ProviderKind;
  readonly service: string;
  /** The language model the session asked for; each assistant message records the one that answered. */
  readonly languageModel: string;
  readonly credential: CredentialKind;
  readonly systemPromptVersion: string;
  /** The Permission Mode the session started in; changes are recorded as events. */
  readonly permissionMode: PermissionMode;
  /** The transcript this session was resumed from, whose conversation it starts with. */
  readonly resumedFrom: string | null;
}

/** A tool result as a transcript keeps it: its images by path alone, never their bytes. */
export type RecordedToolResult = Omit<ToolResult, "images"> & {
  readonly images?: readonly { readonly path: string }[];
};

/** A message as a transcript keeps it. */
export type RecordedMessage =
  | Exclude<Message, ToolResultsMessage>
  | { readonly role: "tool_results"; readonly results: readonly RecordedToolResult[] };

/** The message without its images' bytes, which stay in the Project's Run files. */
function withoutImageBytes(message: Message): RecordedMessage {
  if (message.role !== "tool_results") return message;
  return {
    role: "tool_results",
    results: message.results.map(({ images, ...result }) =>
      images === undefined ? result : { ...result, images: images.map(({ path }) => ({ path })) },
    ),
  };
}

/** An event of the session, recorded as it was emitted: plain JSON with a `type`. */
export interface RecordedEvent {
  readonly type: string;
}

/** Tokens and cost of the whole session, as its closing record states them. */
export interface TranscriptUsage {
  readonly tokens: Usage;
  readonly cost: number | null;
}

/**
 * One line of a transcript file:
 * - `header`: first, once.
 * - `message`: the conversation exactly as the provider contract holds it,
 *   including `native` content; assistant messages name the language model that answered.
 * - `event`: what the session emitted besides streamed text (tool calls with
 *   their Run ids, approvals and the user's answers, mode changes, usage,
 *   misbehaviour, warnings, errors, turn ends).
 * - `compaction`: the conversation from here on is the summary as a user
 *   message, followed by the last `kept` messages before it.
 * - `closing`: last, when the session closed; absent if it never did.
 */
export type TranscriptRecord =
  | ({
      readonly type: "header";
      readonly format: number;
      readonly id: string;
      readonly startedAt: string;
    } & TranscriptHeader)
  | {
      readonly type: "message";
      readonly message: RecordedMessage;
      readonly languageModel?: string;
    }
  | { readonly type: "event"; readonly event: RecordedEvent }
  | { readonly type: "compaction"; readonly summary: string; readonly kept: number }
  | {
      readonly type: "closing";
      readonly endedAt: string;
      readonly playbooksRead: readonly PlaybookRead[];
      readonly usage: TranscriptUsage;
    };

/** A session's transcript being written. */
export interface TranscriptWriter {
  /** Names the transcript: its file is `transcripts/<id>.jsonl`. */
  readonly id: string;
  message(message: Message, languageModel?: string): void;
  event(event: RecordedEvent): void;
  /** The summary that replaced the earlier turns, and how many of the latest messages it kept. */
  compaction(summary: string, kept: number): void;
  /** Write the transcript so far and commit it; saves are made one at a time. */
  save(): Promise<void>;
  /** Add the closing record and save. Records after it are ignored. */
  close(closing: {
    readonly playbooksRead: readonly PlaybookRead[];
    readonly usage: TranscriptUsage;
  }): Promise<void>;
}

export interface StartTranscriptOptions {
  /** The clock, for the start and end times and the id. */
  readonly now?: () => Date;
}

/** Start a transcript for a new session. Nothing is written until the first save. */
export function startTranscript(
  project: Project,
  header: TranscriptHeader,
  options: StartTranscriptOptions = {},
): TranscriptWriter {
  const now = options.now ?? (() => new Date());
  const started = now();
  const id = transcriptId(started);
  const lines: string[] = [];
  let closed = false;
  let saving: Promise<void> = Promise.resolve();
  const add = (record: TranscriptRecord) => {
    if (!closed) lines.push(JSON.stringify(record));
  };
  const save = () => {
    const content = `${lines.join("\n")}\n`;
    const count = lines.length;
    // Chained, so an older save never commits after a newer one.
    saving = saving
      .catch(() => undefined)
      .then(() =>
        project.saveFiles(
          [{ path: `${FOLDER}/${id}${EXTENSION}`, content }],
          `Transcript ${id} (${String(count)} records)`,
        ),
      );
    return saving;
  };

  add({
    type: "header",
    format: TRANSCRIPT_FORMAT,
    id,
    startedAt: started.toISOString(),
    ...header,
  });
  return {
    id,
    message: (message, languageModel) => {
      add({
        type: "message",
        message: withoutImageBytes(message),
        ...(languageModel === undefined ? {} : { languageModel }),
      });
    },
    event: (event) => {
      add({ type: "event", event });
    },
    compaction: (summary, kept) => {
      add({ type: "compaction", summary, kept });
    },
    save,
    close: (closing) => {
      add({ type: "closing", endedAt: now().toISOString(), ...closing });
      closed = true;
      return save();
    },
  };
}

/** Sortable by start time; the random part keeps two sessions started in the same second apart. */
function transcriptId(started: Date): string {
  const stamp = started
    .toISOString()
    .replace(/\.\d+Z$/, "")
    .replaceAll(/[-:]/g, "")
    .replace("T", "-");
  return `${stamp}-${randomBytes(2).toString("hex")}`;
}

/** A saved transcript, read back to resume its session. */
export interface Transcript {
  readonly id: string;
  readonly header: TranscriptHeader;
  /**
   * The conversation to continue from: the last compaction's summary and what
   * followed it, every tool call answered.
   */
  readonly messages: readonly Message[];
  /** Whether the first message is a compaction's Project State summary rather than the user's. */
  readonly summarized: boolean;
}

/** The ids of the Project's transcripts, oldest first. */
export async function listTranscripts(project: ProjectReader): Promise<string[]> {
  return (await project.listFiles(FOLDER))
    .filter((name) => name.endsWith(EXTENSION))
    .map((name) => name.slice(0, -EXTENSION.length));
}

/** Read a transcript by its id, or the latest with `last`, refusing a file that is not one. */
export async function readTranscript(project: ProjectReader, name: string): Promise<Transcript> {
  const id = name === "last" ? (await listTranscripts(project)).at(-1) : name;
  if (id === undefined) throw new TranscriptError("This Project has no transcript to resume yet.");
  if (!/^[\w-]+$/.test(id)) throw new TranscriptError(`"${id}" is not a transcript id.`);
  const path = `${FOLDER}/${id}${EXTENSION}`;
  if (!(await project.exists(path))) {
    throw new TranscriptError(`There is no transcript ${id} in this Project.`);
  }
  const lines = (await project.readText(path)).split("\n").filter((line) => line.trim() !== "");
  let header: TranscriptHeader | undefined;
  let messages: Message[] = [];
  let summarized = false;
  for (const [index, line] of lines.entries()) {
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      throw new TranscriptError(`${path} line ${String(index + 1)} is not valid JSON.`);
    }
    const parsed = recordSchema.safeParse(json);
    if (!parsed.success) {
      throw new TranscriptError(`${path} line ${String(index + 1)} is not a transcript record.`);
    }
    const record = parsed.data;
    if ((index === 0) !== (record.type === "header")) {
      throw new TranscriptError(`${path} does not start with exactly one header.`);
    }
    switch (record.type) {
      case "header":
        header = record;
        break;
      case "message":
        messages.push(record.message);
        break;
      case "compaction":
        messages = [
          { role: "user", text: record.summary },
          ...(record.kept === 0 ? [] : messages.slice(-record.kept)),
        ];
        summarized = true;
        break;
      case "event":
      case "closing":
        break;
    }
  }
  if (header === undefined) throw new TranscriptError(`${path} is empty.`);
  return { id, header, messages: answered(messages), summarized };
}

/** A session that stopped mid-turn may leave tool calls without results; providers need each answered. */
function answered(messages: Message[]): Message[] {
  const last = messages.at(-1);
  if (last?.role !== "assistant" || last.toolCalls.length === 0) return messages;
  const results: ToolResultsMessage = {
    role: "tool_results",
    results: last.toolCalls.map((call) => ({
      callId: call.id,
      content: "Not run: the session ended first.",
      isError: true,
    })),
  };
  return [...messages, results];
}

export class TranscriptError extends Error {
  override readonly name = "TranscriptError";
}

const toolCall = z.object({
  id: z.string(),
  name: z.string(),
  arguments: z.string(),
  input: z.unknown(),
});

const message: z.ZodType<Message> = z.discriminatedUnion("role", [
  z.object({ role: z.literal("user"), text: z.string() }),
  z
    .object({
      role: z.literal("assistant"),
      text: z.string(),
      toolCalls: z.array(toolCall),
      native: z
        .object({
          format: z.enum(["anthropic-messages", "openai-responses"] satisfies NativeFormat[]),
          data: z.unknown(),
        })
        .optional(),
    })
    // An absent `native` is left out, not `undefined`, as the provider contract has it.
    .transform(({ native, ...turn }) => (native === undefined ? turn : { ...turn, native })),
  z.object({
    role: z.literal("tool_results"),
    results: z.array(
      z
        .object({
          callId: z.string(),
          content: z.string(),
          isError: z.boolean(),
          images: z.array(z.object({ path: z.string() })).optional(),
        })
        // Images were kept by path only: a resumed session does not send them
        // again, and tells the language model which it was shown.
        .transform(({ callId, content, isError, images }) => ({
          callId,
          content:
            images === undefined || images.length === 0
              ? content
              : `${content}\n(Shown as images then, not again: ${images.map((image) => image.path).join(", ")})`,
          isError,
        })),
    ),
  }),
]);

const recordSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("header"),
    format: z.literal(TRANSCRIPT_FORMAT),
    id: z.string(),
    startedAt: z.string(),
    provider: z.enum(["anthropic", "openai", "openai-compatible"] satisfies ProviderKind[]),
    service: z.string(),
    languageModel: z.string(),
    credential: z.enum(["api_key", "chatgpt", "none"] satisfies CredentialKind[]),
    systemPromptVersion: z.string(),
    permissionMode: z.enum(PERMISSION_MODES),
    resumedFrom: z.string().nullable(),
  }),
  z.object({ type: z.literal("message"), message, languageModel: z.string().optional() }),
  z.object({ type: z.literal("event"), event: z.looseObject({ type: z.string() }) }),
  z.object({ type: z.literal("compaction"), summary: z.string(), kept: z.int().nonnegative() }),
  z.object({
    type: z.literal("closing"),
    endedAt: z.string(),
    playbooksRead: z.array(z.object({ name: z.string(), version: z.string() })),
    usage: z.unknown(),
  }),
]);
