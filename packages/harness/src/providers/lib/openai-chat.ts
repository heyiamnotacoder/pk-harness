// OpenAI-compatible services (Ollama, OpenRouter, DeepSeek, Groq, Gemini, ...)
// over the Chat Completions API of `openai` (D29), the one API they all share.
import OpenAI from "openai";
import type {
  AssistantTurn,
  ConnectionInfo,
  Message,
  ProviderConnection,
  StopReason,
  ToolCall,
  TurnEvent,
  TurnRequest,
  Usage,
} from "../contract.ts";
import { parseArguments } from "./arguments.ts";
import { toProviderError } from "./errors.ts";
import { classifyOpenAIError } from "./openai-errors.ts";
import type { Transport } from "./transport.ts";

type ChatMessage = OpenAI.Chat.ChatCompletionMessageParam;

export function openAIChatConnection(
  info: ConnectionInfo,
  options: { readonly apiKey: string; readonly baseURL: string; readonly serviceName: string },
  transport: Transport,
): ProviderConnection {
  const client = new OpenAI({
    apiKey: options.apiKey,
    baseURL: options.baseURL,
    ...(transport.fetch === undefined ? {} : { fetch: transport.fetch }),
    ...(transport.maxRetries === undefined ? {} : { maxRetries: transport.maxRetries }),
  });

  return {
    info,
    async *streamTurn(request, streamOptions = {}): AsyncGenerator<TurnEvent> {
      const turn = new TurnAccumulator(info.model);
      try {
        const stream = await client.chat.completions.create(
          requestParams(info.model, request),
          streamOptions.signal === undefined ? {} : { signal: streamOptions.signal },
        );
        for await (const chunk of stream) {
          const text = turn.add(chunk);
          if (text !== "") yield { type: "text", text };
        }
      } catch (error) {
        throw toProviderError(options.serviceName, classifyOpenAIError(error));
      }
      yield { type: "turn_end", turn: turn.finish() };
    },
  };
}

function requestParams(
  model: string,
  request: TurnRequest,
): OpenAI.Chat.ChatCompletionCreateParamsStreaming {
  return {
    model,
    stream: true,
    stream_options: { include_usage: true },
    messages: [
      ...(request.system === "" ? [] : [{ role: "system" as const, content: request.system }]),
      ...request.messages.flatMap(toChatMessages),
    ],
    ...(request.tools.length === 0
      ? {}
      : {
          tools: request.tools.map((tool) => ({
            type: "function" as const,
            function: {
              name: tool.name,
              description: tool.description,
              parameters: { ...tool.inputSchema },
            },
          })),
        }),
    // `max_tokens` rather than `max_completion_tokens`: it is the one every compatible service reads.
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- deprecated by OpenAI only
    ...(request.maxOutputTokens === undefined ? {} : { max_tokens: request.maxOutputTokens }),
  };
}

function toChatMessages(message: Message): ChatMessage[] {
  switch (message.role) {
    case "user":
      return [{ role: "user", content: message.text }];
    case "tool_results":
      return message.results.map((result) => ({
        role: "tool" as const,
        tool_call_id: result.callId,
        content: result.isError ? `Error: ${result.content}` : result.content,
      }));
    case "assistant":
      return [
        {
          role: "assistant",
          content: message.text === "" ? null : message.text,
          ...(message.toolCalls.length === 0
            ? {}
            : {
                tool_calls: message.toolCalls.map((call) => ({
                  id: call.id,
                  type: "function" as const,
                  function: { name: call.name, arguments: call.arguments },
                })),
              }),
        },
      ];
  }
}

interface PartialToolCall {
  id: string;
  name: string;
  arguments: string;
}

/** Builds one assistant turn from streamed chunks, tolerating services that bend the format. */
class TurnAccumulator {
  #text = "";
  readonly #toolCalls = new Map<number, PartialToolCall>();
  #finishReason: string | null = null;
  #usage: Usage | null = null;
  #model: string;

  constructor(model: string) {
    this.#model = model;
  }

  /** Takes one chunk and returns its new text. */
  add(chunk: OpenAI.Chat.ChatCompletionChunk): string {
    if (chunk.model !== "") this.#model = chunk.model;
    if (chunk.usage) {
      const cached = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
      this.#usage = {
        inputTokens: chunk.usage.prompt_tokens - cached,
        outputTokens: chunk.usage.completion_tokens,
        cacheReadTokens: cached,
        cacheWriteTokens: 0,
      };
    }
    let text = "";
    for (const choice of chunk.choices) {
      if (choice.index !== 0) continue;
      text += choice.delta.content ?? "";
      for (const [position, delta] of (choice.delta.tool_calls ?? []).entries()) {
        // Some services leave out `index` when a call arrives in one chunk.
        const index = (delta.index as number | undefined) ?? this.#toolCalls.size + position;
        const call = this.#toolCalls.get(index) ?? { id: "", name: "", arguments: "" };
        if (call.id === "" && delta.id) call.id = delta.id;
        if (call.name === "" && delta.function?.name) call.name = delta.function.name;
        call.arguments += delta.function?.arguments ?? "";
        this.#toolCalls.set(index, call);
      }
      if (choice.finish_reason) this.#finishReason = choice.finish_reason;
    }
    this.#text += text;
    return text;
  }

  finish(): AssistantTurn {
    const toolCalls = [...this.#toolCalls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([index, call]): ToolCall => {
        // Some local services send `{}`-less calls with no arguments or id.
        const text = call.arguments === "" ? "{}" : call.arguments;
        return {
          id: call.id === "" ? `call_${String(index)}` : call.id,
          name: call.name,
          arguments: text,
          input: parseArguments(text),
        };
      });
    return {
      role: "assistant",
      text: this.#text,
      toolCalls,
      stopReason: stopReason(this.#finishReason, toolCalls.length > 0),
      providerStopReason: this.#finishReason ?? "none",
      usage: this.#usage,
      model: this.#model,
    };
  }
}

function stopReason(finishReason: string | null, hasToolCalls: boolean): StopReason {
  switch (finishReason) {
    case "tool_calls":
    case "function_call":
      return "tool_calls";
    case "stop":
      // Ollama reports `stop` even when the turn ends in tool calls.
      return hasToolCalls ? "tool_calls" : "end";
    case "length":
      return "max_tokens";
    case "content_filter":
      return "refusal";
    default:
      return "other";
  }
}
