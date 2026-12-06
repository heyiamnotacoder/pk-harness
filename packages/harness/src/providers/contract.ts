// The provider-neutral contract between the Agent loop and a language-model
// provider. Everything vendor-specific stays behind `ProviderConnection`, so
// adding a provider never touches the loop (ADR-0005).

/** A Tool as the Agent sees it: a name, what it is for, and its input as JSON Schema (D19). */
export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  /** JSON Schema for the Tool's input; always an object schema. */
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

/** One tool call the language model asked for. */
export interface ToolCall {
  /** The provider's id for this call; a tool result answers it by this id. */
  readonly id: string;
  readonly name: string;
  /** The arguments exactly as the language model wrote them (JSON text). */
  readonly arguments: string;
  /**
   * The parsed arguments, or `undefined` when the language model did not write valid
   * JSON. Validating them against the Tool's schema is the Agent loop's job.
   */
  readonly input: unknown;
}

/**
 * A provider's own record of an assistant turn (for example Anthropic thinking
 * blocks with their signatures, or OpenAI reasoning items). A connection that
 * speaks the same `format` sends it back unchanged; any other connection
 * rebuilds the turn from its text and tool calls. JSON-serialisable, so it can
 * be saved with a transcript.
 */
export interface NativeContent {
  readonly format: "anthropic-messages" | "openai-responses";
  readonly data: unknown;
}

export interface UserMessage {
  readonly role: "user";
  readonly text: string;
}

export interface AssistantMessage {
  readonly role: "assistant";
  /** The visible text of the turn, concatenated. */
  readonly text: string;
  readonly toolCalls: readonly ToolCall[];
  readonly native?: NativeContent;
}

/** An image a tool result shows the language model, such as a diagnostic plot. */
export interface ToolImage {
  /** Where the image is in the Project, such as `runs/0007/vpc.png`: what transcripts keep of it. */
  readonly path: string;
  readonly mediaType: "image/png";
  /** The image's bytes, base64-encoded. */
  readonly data: string;
}

export interface ToolResult {
  /** The `ToolCall.id` this result answers. */
  readonly callId: string;
  readonly content: string;
  readonly isError: boolean;
  /**
   * Images shown with the content. Only a connection whose `imagesInToolResults`
   * is true sends them; any other sends the content alone.
   */
  readonly images?: readonly ToolImage[];
}

/** The results of every tool call in the preceding assistant turn. */
export interface ToolResultsMessage {
  readonly role: "tool_results";
  readonly results: readonly ToolResult[];
}

export type Message = UserMessage | AssistantMessage | ToolResultsMessage;

/** How far the language model should reason before answering; omitted means the provider's default. */
export type Effort = "low" | "medium" | "high";

export interface TurnRequest {
  readonly system: string;
  readonly messages: readonly Message[];
  readonly tools: readonly ToolDefinition[];
  /** Upper bound on the turn's output tokens; each connection has a sensible default. */
  readonly maxOutputTokens?: number;
  /** Ignored by connections whose service has no such setting. */
  readonly effort?: Effort;
}

/**
 * Why the turn ended:
 * - `end`: the language model finished its answer.
 * - `tool_calls`: the language model is waiting for the results of its tool calls.
 * - `max_tokens`: the output limit cut the turn short; tool calls may be incomplete.
 * - `refusal`: the provider declined to answer.
 * - `other`: anything else the provider reported (kept in `providerStopReason`).
 */
export type StopReason = "end" | "tool_calls" | "max_tokens" | "refusal" | "other";

export interface Usage {
  /** Input tokens not served from a cache. */
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

/** A finished assistant turn. It is itself an `AssistantMessage`, ready to append to the conversation. */
export interface AssistantTurn extends AssistantMessage {
  readonly stopReason: StopReason;
  /** The provider's own stop reason, for transcripts and debugging. */
  readonly providerStopReason: string;
  /** Token usage, or `null` when the service did not report it. */
  readonly usage: Usage | null;
  /** The language model that produced the turn, as the provider named it. */
  readonly languageModel: string;
}

/**
 * The events of one streamed turn: any number of `text` deltas, then exactly
 * one `turn_end`. Failures are thrown from the iterator as `ProviderError`.
 */
export type TurnEvent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "turn_end"; readonly turn: AssistantTurn };

export interface StreamOptions {
  readonly signal?: AbortSignal;
}

/**
 * How reliably a language model uses tools. Weak ones (local Ollama models, D13) get
 * a warning in the interface and may need stricter handling in the loop.
 */
export type ToolUseStrength = "strong" | "weak";

export type ProviderKind = "anthropic" | "openai" | "openai-compatible";

/**
 * What pays for the connection's requests: an API key, the user's ChatGPT
 * plan (Sign in with ChatGPT), or nothing (a local service such as Ollama).
 */
export type CredentialKind = "api_key" | "chatgpt" | "none";

/** What a language model charges, in US dollars per million tokens of each kind. */
export interface Price {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export interface ConnectionInfo {
  readonly provider: ProviderKind;
  /** The service behind the connection: `anthropic`, `openai`, or an OpenAI-compatible service such as `ollama`. */
  readonly service: string;
  /** The language model's id at the provider, such as `claude-opus-5-5`. */
  readonly languageModel: string;
  readonly toolUse: ToolUseStrength;
  readonly credential: CredentialKind;
  /**
   * What the language model charges, or `null` when unknown or when the user's
   * ChatGPT plan pays: then only tokens are counted.
   */
  readonly price: Price | null;
  /**
   * The most input tokens one request may hold, or `null` when unknown: then
   * the conversation is never compacted (D31).
   */
  readonly contextWindow: number | null;
  /** Whether the connection sends a tool result's images to the language model. */
  readonly imagesInToolResults: boolean;
}

/** A connection to one language model at one provider. */
export interface ProviderConnection {
  readonly info: ConnectionInfo;
  streamTurn(request: TurnRequest, options?: StreamOptions): AsyncIterable<TurnEvent>;
}

export type ProviderErrorKind =
  | "config"
  | "auth"
  | "permission"
  | "not_found"
  | "bad_request"
  | "rate_limit"
  | "overloaded"
  | "server"
  | "connection"
  | "cancelled"
  | "invalid_response";

/** Any failure of a provider connection, in provider-neutral terms. */
export class ProviderError extends Error {
  override readonly name = "ProviderError";
  readonly kind: ProviderErrorKind;
  /** Whether trying the same request again later may succeed. */
  readonly retryable: boolean;
  /** The HTTP status, when the failure came from one. */
  readonly status: number | undefined;

  constructor(
    kind: ProviderErrorKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.kind = kind;
    this.retryable = RETRYABLE.has(kind);
    this.status = options.status;
  }
}

const RETRYABLE: ReadonlySet<ProviderErrorKind> = new Set([
  "rate_limit",
  "overloaded",
  "server",
  "connection",
]);
