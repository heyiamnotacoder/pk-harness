// The OpenAI connection, over the Responses API of `openai` (D28). Responses
// rather than Chat Completions because it carries reasoning across turns and
// because Sign in with ChatGPT (M2-2) speaks it too.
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
} from "../contract.ts";
import { ProviderError } from "../contract.ts";
import { parseArguments } from "./arguments.ts";
import { classifyOpenAIError } from "./openai-errors.ts";
import { toProviderError } from "./errors.ts";
import type { Transport } from "./transport.ts";

type InputItem = OpenAI.Responses.ResponseInputItem;

export function openAIResponsesConnection(
  info: ConnectionInfo,
  apiKey: string,
  transport: Transport,
): ProviderConnection {
  const client = new OpenAI({
    apiKey,
    ...(transport.fetch === undefined ? {} : { fetch: transport.fetch }),
    ...(transport.maxRetries === undefined ? {} : { maxRetries: transport.maxRetries }),
  });

  return {
    info,
    async *streamTurn(request, options = {}): AsyncGenerator<TurnEvent> {
      let final: OpenAI.Responses.Response | undefined;
      try {
        const stream = await client.responses.create(
          requestParams(info.model, request),
          options.signal === undefined ? {} : { signal: options.signal },
        );
        for await (const event of stream) {
          switch (event.type) {
            case "response.output_text.delta":
              yield { type: "text", text: event.delta };
              break;
            case "response.completed":
            case "response.incomplete":
              final = event.response;
              break;
            case "response.failed":
              throw new ProviderError(
                "server",
                `OpenAI: ${event.response.error?.message ?? "the response failed"}`,
              );
            case "error":
              throw new ProviderError("server", `OpenAI: ${event.message}`);
            default:
              break;
          }
        }
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        throw toProviderError("OpenAI", classifyOpenAIError(error));
      }
      if (final === undefined) {
        throw new ProviderError("invalid_response", "OpenAI: the stream ended without a response.");
      }
      yield { type: "turn_end", turn: toTurn(final) };
    },
  };
}

function requestParams(
  model: string,
  request: TurnRequest,
): OpenAI.Responses.ResponseCreateParamsStreaming {
  return {
    model,
    stream: true,
    // Nothing is kept on OpenAI's side; reasoning travels with the conversation instead.
    store: false,
    include: ["reasoning.encrypted_content"],
    ...(request.system === "" ? {} : { instructions: request.system }),
    input: request.messages.flatMap(toInputItems),
    ...(request.tools.length === 0
      ? {}
      : {
          tools: request.tools.map((tool) => ({
            type: "function" as const,
            name: tool.name,
            description: tool.description,
            parameters: { ...tool.inputSchema },
            strict: false,
          })),
        }),
    ...(request.maxOutputTokens === undefined
      ? {}
      : { max_output_tokens: request.maxOutputTokens }),
    ...(request.effort === undefined ? {} : { reasoning: { effort: request.effort } }),
  };
}

function toInputItems(message: Message): InputItem[] {
  switch (message.role) {
    case "user":
      return [{ role: "user", content: message.text }];
    case "tool_results":
      return message.results.map((result) => ({
        type: "function_call_output" as const,
        call_id: result.callId,
        output: result.isError ? `Error: ${result.content}` : result.content,
      }));
    case "assistant":
      if (message.native?.format === "openai-responses") {
        // Our own earlier output items, replayed unchanged, reasoning included.
        return message.native.data as InputItem[];
      }
      return [
        ...(message.text === "" ? [] : [{ role: "assistant" as const, content: message.text }]),
        ...message.toolCalls.map((call) => ({
          type: "function_call" as const,
          call_id: call.id,
          name: call.name,
          arguments: call.arguments,
        })),
      ];
  }
}

function toTurn(response: OpenAI.Responses.Response): AssistantTurn {
  let text = "";
  let refused = false;
  const toolCalls: ToolCall[] = [];
  for (const item of response.output) {
    if (item.type === "message") {
      for (const part of item.content) {
        if (part.type === "output_text") text += part.text;
        else refused = true;
      }
    } else if (item.type === "function_call") {
      toolCalls.push({
        id: item.call_id,
        name: item.name,
        arguments: item.arguments,
        input: parseArguments(item.arguments),
      });
    }
  }
  const incomplete = response.incomplete_details?.reason;
  const usage = response.usage;
  const cached = usage?.input_tokens_details.cached_tokens ?? 0;
  return {
    role: "assistant",
    text,
    toolCalls,
    native: { format: "openai-responses", data: response.output },
    stopReason: stopReason(response.status, incomplete, refused, toolCalls.length > 0),
    providerStopReason:
      incomplete === undefined ? String(response.status) : `incomplete: ${incomplete}`,
    usage:
      usage === undefined
        ? null
        : {
            inputTokens: usage.input_tokens - cached,
            outputTokens: usage.output_tokens,
            cacheReadTokens: cached,
            cacheWriteTokens: usage.input_tokens_details.cache_write_tokens,
          },
    model: response.model,
  };
}

function stopReason(
  status: OpenAI.Responses.ResponseStatus | undefined,
  incomplete: string | undefined,
  refused: boolean,
  hasToolCalls: boolean,
): StopReason {
  if (status === "incomplete") {
    if (incomplete === "max_output_tokens") return "max_tokens";
    if (incomplete === "content_filter") return "refusal";
    return "other";
  }
  if (status !== "completed") return "other";
  if (refused) return "refusal";
  return hasToolCalls ? "tool_calls" : "end";
}
