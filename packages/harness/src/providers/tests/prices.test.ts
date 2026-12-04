// Prices per service and language model, overridable in the user's settings file.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { connect, costOf } from "../index.ts";
import { defaultSettingsFile, fileSettingsStore } from "../settings.ts";
import { noSavedCredentials } from "./conversation.ts";

const keys = { credentials: noSavedCredentials, env: { ANTHROPIC_API_KEY: "test-key" } };

describe("prices", () => {
  it("knows the published price of a language model, in US dollars per million tokens", async () => {
    // https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-04 (5-minute cache writes).
    const connection = await connect({ provider: "anthropic" }, keys);
    expect(connection.info.price).toEqual({ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 });
  });

  it("is unknown for a language model it has no price for", async () => {
    const connection = await connect(
      { provider: "anthropic", languageModel: "claude-unreleased" },
      keys,
    );
    expect(connection.info.price).toBeNull();
  });

  it("takes the user's price over the built-in one", async () => {
    const price = { input: 1, output: 2, cacheRead: 0, cacheWrite: 1 };
    const connection = await connect(
      { provider: "anthropic" },
      { ...keys, settings: { prices: { anthropic: { "claude-opus-5-5": price } } } },
    );
    expect(connection.info.price).toEqual(price);
  });

  it("counts local language models as free", async () => {
    const connection = await connect(
      { provider: "openai-compatible", service: "ollama", languageModel: "qwen3:8b" },
      keys,
    );
    expect(connection.info.price).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });

  it("costs each kind of token at its own price", () => {
    const usage = {
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      cacheReadTokens: 2_000_000,
      cacheWriteTokens: 100_000,
    };
    expect(costOf(usage, { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 })).toBeCloseTo(
      4 + 10 + 0.4 + 0.5,
      10,
    );
  });
});

describe("settings", () => {
  it("lives next to the credentials in the user's configuration directory", () => {
    expect(defaultSettingsFile({}, "linux", "/home/ada")).toBe(
      "/home/ada/.config/pk-harness/settings.json",
    );
  });

  it("is empty until written, then reads back what was written", async () => {
    const file = join(
      await mkdtemp(join(tmpdir(), "pkh-settings-")),
      "pk-harness",
      "settings.json",
    );
    const store = fileSettingsStore(file);
    expect(await store.read()).toEqual({});

    const settings = {
      prices: { openrouter: { "*": { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1 } } },
    };
    await store.write(settings);
    expect(await store.read()).toEqual(settings);
  });

  it("remembers the last provider and language model next to the price overrides", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "pkh-settings-")), "settings.json");
    const store = fileSettingsStore(file);
    const settings = {
      prices: { ollama: { "*": { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } },
      connection: {
        provider: "openai-compatible",
        service: "custom",
        languageModel: "qwen3:32b",
        baseURL: "http://gpu-box:8000/v1",
        toolUse: "weak",
      },
    } as const;
    await store.write(settings);
    expect(await store.read()).toEqual(settings);

    await writeFile(
      file,
      JSON.stringify({ version: 1, connection: { provider: "openai-compatible", service: "x" } }),
    );
    await expect(store.read()).rejects.toThrow(file);
  });

  it("refuses a file that is not pk-harness settings, naming it", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "pkh-settings-")), "settings.json");
    await writeFile(
      file,
      JSON.stringify({ version: 1, prices: { anthropic: { x: { input: -1 } } } }),
    );
    await expect(fileSettingsStore(file).read()).rejects.toThrow(file);
  });
});
