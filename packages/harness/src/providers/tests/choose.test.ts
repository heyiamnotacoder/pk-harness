// Which connection to open: what the user asks for now, filled in from their last choice.
import { describe, expect, it } from "vitest";
import { chooseConnection, ProviderError } from "../index.ts";

describe("choosing a connection", () => {
  it("is Anthropic's default language model the first time", () => {
    expect(chooseConnection({}, undefined)).toEqual({ provider: "anthropic" });
  });

  it("is the last choice when nothing is asked for, and keeps it when only the language model changes", () => {
    const last = {
      provider: "openai-compatible",
      service: "custom",
      languageModel: "qwen3:32b",
      baseURL: "http://gpu-box:8000/v1",
    } as const;
    expect(chooseConnection({}, last)).toEqual(last);
    expect(chooseConnection({ languageModel: "qwen3:8b" }, last)).toEqual({
      ...last,
      languageModel: "qwen3:8b",
    });
  });

  it("starts afresh on another provider, but keeps the language model when the provider is the same", () => {
    const last = { provider: "openai", languageModel: "gpt-6.2-astra-mini" } as const;
    expect(chooseConnection({ provider: "anthropic" }, last)).toEqual({ provider: "anthropic" });
    expect(chooseConnection({ provider: "openai" }, last)).toEqual(last);
    expect(chooseConnection({ provider: "ollama", languageModel: "qwen3:8b" }, last)).toEqual({
      provider: "openai-compatible",
      service: "ollama",
      languageModel: "qwen3:8b",
    });
  });

  it("refuses what cannot work, saying how to fix it", () => {
    const refusal = (choice: Parameters<typeof chooseConnection>[0]) => {
      try {
        chooseConnection(choice, undefined);
      } catch (error) {
        expect(error).toBeInstanceOf(ProviderError);
        return (error as ProviderError).message;
      }
      throw new Error("Expected a refusal.");
    };
    expect(refusal({ provider: "mistral" })).toMatch(
      /Unknown provider "mistral".*anthropic, openai, ollama/,
    );
    expect(refusal({ provider: "ollama" })).toMatch(/Name a language model to use with Ollama/);
    expect(refusal({ provider: "anthropic", baseURL: "http://x" })).toMatch(
      /only for OpenAI-compatible services/,
    );
  });
});
