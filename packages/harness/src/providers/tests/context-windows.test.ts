// Each language model's context window, overridable in the user's settings file (D31).
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { connect } from "../index.ts";
import { fileSettingsStore } from "../settings.ts";
import { noSavedCredentials } from "./conversation.ts";

const keys = {
  credentials: noSavedCredentials,
  env: { ANTHROPIC_API_KEY: "test-key", OPENAI_API_KEY: "test-key" },
};

describe("context windows", () => {
  it("knows the published context window of a language model, in input tokens", async () => {
    // https://platform.claude.com/docs/en/about-claude/models (1M for the Claude 5 family) and
    // https://developers.openai.com/api/docs/models/gpt-6.2-astra (922,000 input tokens), read 2026-12-05.
    expect((await connect({ provider: "anthropic" }, keys)).info.contextWindow).toBe(1_000_000);
    expect((await connect({ provider: "openai" }, keys)).info.contextWindow).toBe(922_000);
  });

  it("is unknown for a language model it has no context window for", async () => {
    const connection = await connect(
      { provider: "openai-compatible", service: "ollama", languageModel: "qwen3:8b" },
      keys,
    );
    expect(connection.info.contextWindow).toBeNull();
  });

  it("takes the user's context window over the built-in one, also for any language model of a service", async () => {
    const settings = {
      contextWindows: { anthropic: { "claude-opus-5-5": 200_000 }, ollama: { "*": 32_768 } },
    };
    const anthropic = await connect({ provider: "anthropic" }, { ...keys, settings });
    const ollama = await connect(
      { provider: "openai-compatible", service: "ollama", languageModel: "qwen3:8b" },
      { ...keys, settings },
    );
    expect(anthropic.info.contextWindow).toBe(200_000);
    expect(ollama.info.contextWindow).toBe(32_768);
  });

  it("are kept in the settings file", async () => {
    const store = fileSettingsStore(
      join(await mkdtemp(join(tmpdir(), "pkh-settings-")), "settings.json"),
    );
    const settings = { contextWindows: { ollama: { "*": 32_768 } } };
    await store.write(settings);
    expect(await store.read()).toEqual(settings);
  });
});
