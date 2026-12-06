// The OpenAI connection, over the Responses API of `openai` (D28). Responses
// rather than Chat Completions because it carries reasoning across turns and
// because Sign in with ChatGPT speaks it too: with a ChatGPT sign-in the same
// requests go to the same API with the sign-in's access token, shaped to the
// plan route's preview limits (tools in a namespace, no output-token limit).
import OpenAI from "openai";
import type {
  AssistantTurn,
  ConnectionInfo,
  Message,
  ProviderConnection,
  StopReason,
  ToolCall,
  ToolResult,
  TurnEvent,
  TurnRequest,
} from "../contract.ts";
import { ProviderError } from "../contract.ts";
import { parseArguments } from "./arguments.ts";
import { withAccessToken, type AccessTokens } from "./chatgpt/access-token.ts";
import { kindForCode, toProviderError, type KitFailure } from "./errors.ts";
import {
  classifyOpenAIError,
  openAIClient,
  toolResultText,
  usageNetOfCache,
} from "./openai-kit.ts";
import type { Transport } from "./transport.ts";

type InputItem = OpenAI.Responses.ResponseInputItem;
type Stream = AsyncIterable<OpenAI.Responses.ResponseStreamEvent>;

/** How requests are paid for: the user's API key, or their ChatGPT plan. */
export type ResponsesAuth =
  | { readonly kind: "api_key"; readonly apiKey: string }
  | { readonly kind: "chatgpt"; readonly tokens: AccessTokens };

/** The namespace the plan route needs function tools grouped in. */
const PLAN_TOOL_NAMESPACE = "pkh";

export function openAIResponsesConnection(
  info: ConnectionInfo,
  auth: ResponsesAuth,
  transport: Transport,
): ProviderConnection {
  async function open(
    params: OpenAI.Responses.ResponseCreateParamsStreaming,
    signal: AbortSignal | undefined,
  ): Promise<Stream> {
    const send = async (client: OpenAI): Promise<Stream> => {
      try {
        return await client.responses.create(params, signal === undefined ? {} : { signal });
      } catch (error) {
        throw toProviderError("OpenAI", withPlanAdvice(classifyOpenAIError(error)));
      }
    };
    if (auth.kind === "api_key") return send(openAIClient(auth.apiKey, undefined, transport));
    return withAccessToken(auth.tokens, (token) => send(openAIClient(token, undefined, transport)));
  }

  return {
    info,
    async *streamTurn(request, options = {}): AsyncGenerator<TurnEvent> {
      const params = requestParams(info.languageModel, request, auth.kind === "chatgpt");
      const stream = await open(params, options.signal);
      let final: OpenAI.Responses.Response | undefined;
      try {
        for await (const event of stream) {
          switch (event.type) {
            case "response.output_text.delta":
              yield { type: "text", text: event.delta };
              break;
            case "response.completed":
            case "response.incomplete":
              final = event.response;
              break;
            case "response.failed": {
              const { error } = event.response;
              throw new ProviderError(
                kindForCode(error?.code),
                `OpenAI: ${error?.message ?? "the response failed"}${planAdvice(error?.code)}`,
              );
            }
            case "error":
              throw new ProviderError(
                kindForCode(event.code),
                `OpenAI: ${event.message}${planAdvice(event.code)}`,
              );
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

/**
 * The request for one turn. On the ChatGPT plan route function tools must sit
 * in a namespace and `max_output_tokens` is not accepted, so `maxOutputTokens`
 * is dropped there.
 */
function requestParams(
  model: string,
  request: TurnRequest,
  planRoute: boolean,
): OpenAI.Responses.ResponseCreateParamsStreaming {
  const functions = request.tools.map((tool) => ({
    type: "function" as const,
    name: tool.name,
    description: tool.description,
    parameters: { ...tool.inputSchema },
    strict: false,
  }));
  const tools: OpenAI.Responses.Tool[] = planRoute
    ? [
        {
          type: "namespace",
          name: PLAN_TOOL_NAMESPACE,
          description: "pk-harness Tools and actions.",
          tools: functions,
        },
      ]
    : functions;
  return {
    model,
    stream: true,
    // Nothing is kept on OpenAI's side; reasoning travels with the conversation instead.
    store: false,
    include: ["reasoning.encrypted_content"],
    ...(request.system === "" ? {} : { instructions: request.system }),
    input: request.messages.flatMap((message) => toInputItems(message, planRoute)),
    ...(functions.length === 0 ? {} : { tools }),
    ...(request.maxOutputTokens === undefined || planRoute
      ? {}
      : { max_output_tokens: request.maxOutputTokens }),
    ...(request.effort === undefined ? {} : { reasoning: { effort: request.effort } }),
  };
}

/** The result's text, or its text and then each image after its path. */
function toolResultOutput(
  result: ToolResult,
): string | OpenAI.Responses.ResponseFunctionCallOutputItemList {
  const text = toolResultText(result);
  const images = result.images ?? [];
  if (images.length === 0) return text;
  return [
    { type: "input_text", text },
    ...images.flatMap((image) => [
      { type: "input_text" as const, text: image.path },
      {
        type: "input_image" as const,
        image_url: `data:${image.mediaType};base64,${image.data}`,
      },
    ]),
  ];
}

function toInputItems(message: Message, planRoute: boolean): InputItem[] {
  switch (message.role) {
    case "user":
      return [{ role: "user", content: message.text }];
    case "tool_results":
      return message.results.map((result) => ({
        type: "function_call_output" as const,
        call_id: result.callId,
        output: toolResultOutput(result),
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
          ...(planRoute ? { namespace: PLAN_TOOL_NAMESPACE } : {}),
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
        : usageNetOfCache({
            input: usage.input_tokens,
            cached: usage.input_tokens_details.cached_tokens,
            output: usage.output_tokens,
            cacheWrite: usage.input_tokens_details.cache_write_tokens,
          }),
    languageModel: response.model,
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

/** What a ChatGPT plan's usage limit asks of the user, per the guide's error table. */
function planAdvice(code: string | null | undefined): string {
  return code === "subscription_sharing_usage_limit_exceeded"
    ? " Check your ChatGPT plan's usage at https://chatgpt.com/settings/usage."
    : "";
}

function withPlanAdvice(failure: KitFailure): KitFailure {
  return failure.kind === "api"
    ? { ...failure, message: `${failure.message}${planAdvice(failure.code)}` }
    : failure;
}
