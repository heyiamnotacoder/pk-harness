// The Anthropic connection, over the Messages API of `@anthropic-ai/sdk` (D28).
import Anthropic, {
  AnthropicError,
  APIConnectionError,
  APIError,
  APIUserAbortError,
} from "@anthropic-ai/sdk";
import type {
  ConnectionInfo,
  Message,
  ProviderConnection,
  StopReason,
  ToolCall,
  ToolResult,
  TurnEvent,
  TurnRequest,
  AssistantTurn,
} from "../contract.ts";
import { argumentsObject } from "./arguments.ts";
import { toProviderError, type KitFailure } from "./errors.ts";
import { kitOptions, type Transport } from "./transport.ts";

/** Streaming lets a turn use the language model's full output; 64k is room for long answers. */
const DEFAULT_MAX_OUTPUT_TOKENS = 64_000;

export function anthropicConnection(
  info: ConnectionInfo,
  apiKey: string,
  transport: Transport,
): ProviderConnection {
  const client = new Anthropic({
    apiKey,
    ...kitOptions(transport),
  });

  return {
    info,
    async *streamTurn(request, options = {}): AsyncGenerator<TurnEvent> {
      const stream = client.messages.stream(
        requestParams(info.languageModel, request),
        options.signal === undefined ? {} : { signal: options.signal },
      );
      let finished = false;
      try {
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            yield { type: "text", text: event.delta.text };
          }
        }
        const message = await stream.finalMessage();
        finished = true;
        yield { type: "turn_end", turn: toTurn(message) };
      } catch (error) {
        throw toProviderError("Anthropic", classify(error));
      } finally {
        // The consumer stopped early: stop the HTTP stream too.
        if (!finished) stream.abort();
      }
    },
  };
}

function requestParams(model: string, request: TurnRequest): Anthropic.MessageStreamParams {
  return {
    model,
    max_tokens: request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
    // Cache the stable prefix (tools, system prompt, history) between turns.
    cache_control: { type: "ephemeral" },
    ...(request.system === "" ? {} : { system: request.system }),
    messages: request.messages.map(toMessageParam),
    ...(request.tools.length === 0
      ? {}
      : {
          tools: request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: { ...tool.inputSchema, type: "object" as const },
          })),
        }),
    ...(request.effort === undefined ? {} : { output_config: { effort: request.effort } }),
  };
}

/** The result's text, or its text and then each image after its path. */
function toolResultContent(
  result: ToolResult,
): string | (Anthropic.TextBlockParam | Anthropic.ImageBlockParam)[] {
  const images = result.images ?? [];
  if (images.length === 0) return result.content;
  return [
    { type: "text", text: result.content },
    ...images.flatMap((image) => [
      { type: "text" as const, text: image.path },
      {
        type: "image" as const,
        source: { type: "base64" as const, media_type: image.mediaType, data: image.data },
      },
    ]),
  ];
}

function toMessageParam(message: Message): Anthropic.MessageParam {
  switch (message.role) {
    case "user":
      return { role: "user", content: message.text };
    case "tool_results":
      return {
        role: "user",
        content: message.results.map((result) => ({
          type: "tool_result" as const,
          tool_use_id: result.callId,
          content: toolResultContent(result),
          is_error: result.isError,
        })),
      };
    case "assistant":
      if (message.native?.format === "anthropic-messages") {
        // Our own earlier output, replayed unchanged: thinking blocks and their
        // signatures must reach the API exactly as it sent them.
        return { role: "assistant", content: message.native.data as Anthropic.ContentBlockParam[] };
      }
      return {
        role: "assistant",
        content: [
          ...(message.text === "" ? [] : [{ type: "text" as const, text: message.text }]),
          ...message.toolCalls.map((call) => ({
            type: "tool_use" as const,
            id: call.id,
            name: call.name,
            input: argumentsObject(call.input),
          })),
        ],
      };
  }
}

function toTurn(message: Anthropic.Message): AssistantTurn {
  const text = message.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
  const toolCalls = message.content.flatMap((block): ToolCall[] =>
    block.type === "tool_use"
      ? [
          {
            id: block.id,
            name: block.name,
            arguments: JSON.stringify(block.input),
            input: block.input,
          },
        ]
      : [],
  );
  const { usage } = message;
  return {
    role: "assistant",
    text,
    toolCalls,
    native: { format: "anthropic-messages", data: message.content },
    stopReason: stopReason(message.stop_reason),
    providerStopReason: message.stop_reason ?? "none",
    usage: {
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      cacheReadTokens: usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
    },
    languageModel: message.model,
  };
}

function stopReason(reason: Anthropic.StopReason | null): StopReason {
  switch (reason) {
    case "end_turn":
    case "stop_sequence":
      return "end";
    case "tool_use":
      return "tool_calls";
    case "max_tokens":
    case "model_context_window_exceeded":
      return "max_tokens";
    case "refusal":
      return "refusal";
    default:
      return "other";
  }
}

/** Classifies a failure from `@anthropic-ai/sdk`; anything else is rethrown. */
function classify(error: unknown): KitFailure {
  if (error instanceof APIUserAbortError) return { kind: "cancelled", cause: error };
  if (error instanceof APIConnectionError) {
    return { kind: "connection", cause: error, message: error.message };
  }
  if (isAPIError(error)) {
    // An error event inside a stream has no HTTP status, only its type.
    return {
      kind: "api",
      status: error.status,
      code: errorType(error.error),
      message: error.message,
      cause: error,
    };
  }
  if (error instanceof AnthropicError) {
    return { kind: "invalid", message: error.message, cause: error };
  }
  throw error;
}

/** `instanceof` alone types the error's status and body as `any`. */
function isAPIError(error: unknown): error is APIError {
  return error instanceof APIError;
}

/** The `error.type` of an Anthropic error body, such as `overloaded_error`. */
function errorType(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("error" in body)) return undefined;
  const inner = body.error;
  if (typeof inner !== "object" || inner === null || !("type" in inner)) return undefined;
  return typeof inner.type === "string" ? inner.type : undefined;
}
