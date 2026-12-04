// The language models a ChatGPT plan offers, from the account's own catalog,
// as the guide's "Models and inference" page describes it.
import { ProviderError } from "../../contract.ts";
import { toProviderError } from "../errors.ts";
import type { Transport } from "../transport.ts";
import { RESOURCE } from "./auth-server.ts";
import { withAccessToken, type AccessTokens } from "./access-token.ts";

/** The first language model the account lists for display, in OpenAI's own order. */
export async function defaultPlanLanguageModel(
  tokens: AccessTokens,
  transport: Transport,
): Promise<string> {
  const fetch = transport.fetch ?? globalThis.fetch;
  const body = await withAccessToken(tokens, async (accessToken) => {
    let response: Response;
    try {
      response = await fetch(`${RESOURCE}/models`, {
        headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw toProviderError("OpenAI", {
        kind: "connection",
        cause: error,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    const parsed: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      throw toProviderError("OpenAI", {
        kind: "api",
        status: response.status,
        code: errorCode(parsed),
        message: `listing your ChatGPT plan's language models failed (${String(response.status)})`,
        cause: parsed,
      });
    }
    return parsed;
  });
  // The wire format calls them `models`; in pk-harness they are language models.
  const languageModels = (body as { models?: unknown } | undefined)?.models;
  const listed = Array.isArray(languageModels)
    ? languageModels.find(
        (languageModel: unknown): languageModel is { slug: string } =>
          typeof languageModel === "object" &&
          languageModel !== null &&
          (languageModel as Record<string, unknown>)["visibility"] === "list" &&
          typeof (languageModel as Record<string, unknown>)["slug"] === "string",
      )
    : undefined;
  if (listed === undefined) {
    throw new ProviderError(
      "config",
      "Your ChatGPT plan lists no language model for pk-harness; name one in the configuration.",
    );
  }
  return listed.slug;
}

function errorCode(body: unknown): string | undefined {
  const code = (body as { error?: { code?: unknown } } | undefined)?.error?.code;
  return typeof code === "string" ? code : undefined;
}
