import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultCredentialsFile, fileCredentialStore } from "../credentials.ts";
import { connect } from "../index.ts";
import { ask, collect, QUESTION } from "./conversation.ts";

async function temporaryFile(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), "pkh-credentials-")), "pk-harness", "credentials.json");
}

describe("credentials", () => {
  it("keeps API keys in the user's configuration directory", () => {
    expect(defaultCredentialsFile({}, "linux", "/home/ada")).toBe(
      "/home/ada/.config/pk-harness/credentials.json",
    );
    expect(defaultCredentialsFile({ XDG_CONFIG_HOME: "/xdg" }, "darwin", "/Users/ada")).toBe(
      "/xdg/pk-harness/credentials.json",
    );
    expect(
      defaultCredentialsFile(
        { APPDATA: "C:\\Users\\ada\\AppData\\Roaming" },
        "win32",
        "C:\\Users\\ada",
      ),
    ).toMatch(/AppData[\\/]Roaming[\\/]pk-harness[\\/]credentials\.json$/);
  });

  it("stores, reads and removes a key in a file only its owner can read", async () => {
    const file = await temporaryFile();
    const store = fileCredentialStore(file);

    await store.write("anthropic", { type: "api_key", apiKey: "sk-ant-1" });
    await store.write("groq", { type: "api_key", apiKey: "gsk-2" });
    await store.remove("anthropic");

    expect(await store.read("anthropic")).toBeUndefined();
    expect(await store.read("groq")).toEqual({ type: "api_key", apiKey: "gsk-2" });
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
      version: 1,
      credentials: { groq: { type: "api_key", apiKey: "gsk-2" } },
    });
    if (process.platform !== "win32") {
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    }
  });

  it("tightens a configuration folder that others can read", async () => {
    const file = await temporaryFile();
    await mkdir(dirname(file), { recursive: true, mode: 0o755 });

    await fileCredentialStore(file).write("groq", { type: "api_key", apiKey: "gsk-2" });

    if (process.platform !== "win32") {
      expect((await stat(dirname(file))).mode & 0o777).toBe(0o700);
    }
  });

  it("refuses to connect from an unreadable credentials file, saying why", async () => {
    const file = await temporaryFile();
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, "not json");

    await expect(
      connect({ provider: "anthropic" }, { env: {}, credentials: fileCredentialStore(file) }),
    ).rejects.toMatchObject({ kind: "config" });
  });

  it("reads nothing when no file has been written", async () => {
    expect(await fileCredentialStore(await temporaryFile()).read("openai")).toBeUndefined();
  });

  it("prefers the environment variable to the saved key", async () => {
    const store = fileCredentialStore(await temporaryFile());
    await store.write("anthropic", { type: "api_key", apiKey: "saved" });
    let sentKey: string | null = null;
    const connection = await connect(
      { provider: "anthropic" },
      {
        env: { ANTHROPIC_API_KEY: "from-env" },
        credentials: store,
        transport: {
          maxRetries: 0,
          fetch: (input, init) => {
            sentKey = new Request(input, init).headers.get("authorization");
            return Promise.resolve(new Response("{}", { status: 400 }));
          },
        },
      },
    );

    await expect(collect(connection.streamTurn(ask([QUESTION])))).rejects.toMatchObject({
      kind: "bad_request",
    });
    expect(sentKey).toBe("Bearer from-env");
  });

  it("falls back to the saved key, and says where to put one when there is none", async () => {
    const store = fileCredentialStore(await temporaryFile());
    await expect(
      connect({ provider: "openai" }, { env: {}, credentials: store }),
    ).rejects.toMatchObject({
      kind: "auth",
      message:
        "No API key for OpenAI: set OPENAI_API_KEY, save an API key with `pkh login openai` " +
        "or sign in with `pkh login chatgpt`.",
    });

    await store.write("openai", { type: "api_key", apiKey: "saved" });
    const connection = await connect({ provider: "openai" }, { env: {}, credentials: store });

    expect(connection.info).toEqual({
      provider: "openai",
      service: "openai",
      languageModel: "gpt-6.2-astra",
      toolUse: "strong",
      credential: "api_key",
      price: { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
      contextWindow: 922_000,
      imagesInToolResults: true,
    });
  });
});
