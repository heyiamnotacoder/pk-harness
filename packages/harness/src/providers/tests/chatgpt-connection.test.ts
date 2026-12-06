import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fileCredentialStore, type CredentialStore } from "../credentials.ts";
import { connect } from "../index.ts";
import { signInWithChatGPT } from "../login.ts";
import { cassette } from "./cassette.ts";
import { ask, collect, QUESTION } from "./conversation.ts";
import {
  fakeChatGPT,
  ISSUED_CLIENT_ID,
  savedChatGPT,
  type FakeChatGPTOptions,
} from "./fake-chatgpt.ts";

/** A user signed in with ChatGPT, with no OpenAI API key anywhere. */
async function signedIn(options: FakeChatGPTOptions = {}) {
  const tape = await cassette("chatgpt/tool-call");
  const replay = tape.transport.fetch ?? globalThis.fetch;
  const chatgpt = fakeChatGPT({ responses: (request) => replay(request), ...options });
  const file = join(await mkdtemp(join(tmpdir(), "pkh-chatgpt-")), "credentials.json");
  const store = fileCredentialStore(file);
  await signInWithChatGPT({
    credentials: store,
    transport: chatgpt.transport,
    openBrowser: (url) => chatgpt.browser(url),
    port: 0,
  });
  const open = (credentials: CredentialStore = store) =>
    connect({ provider: "openai" }, { env: {}, credentials, transport: chatgpt.transport });
  /** Connects afresh and runs one turn, as a new `pkh` process would. */
  const turn = async (credentials: CredentialStore = store) =>
    collect((await open(credentials)).streamTurn(ask([QUESTION])));
  return { tape, chatgpt, store, file, open, turn };
}

/** Moves the saved access token's expiry into the past. */
async function expireSavedToken(store: CredentialStore): Promise<void> {
  const credential = await savedChatGPT(store);
  if (credential?.tokens === undefined) throw new Error("not signed in");
  await store.write("chatgpt", {
    ...credential,
    tokens: { ...credential.tokens, expiresAt: new Date(Date.now() - 1000).toISOString() },
  });
}

describe("OpenAI through a ChatGPT plan", () => {
  it("uses the ChatGPT sign-in when no API key is configured", async () => {
    const { tape, chatgpt, open } = await signedIn();
    const connection = await open();

    const { turn } = await collect(
      connection.streamTurn(ask([QUESTION], { maxOutputTokens: 500 })),
    );

    expect(connection.info).toEqual({
      provider: "openai",
      service: "openai",
      // The account's own catalog decides the default language model.
      languageModel: "gpt-6.2-sol",
      toolUse: "strong",
      credential: "chatgpt",
      // The plan pays, so no money is counted.
      price: null,
      contextWindow: 922_000,
      imagesInToolResults: true,
    });
    // Tools grouped in a namespace and no output limit, as the plan route requires.
    expect(tape.sent()).toEqual(tape.recorded());
    expect(chatgpt.callsTo("/v1/responses")[0]?.authorization).toBe("Bearer access-1");
    expect(turn).toMatchObject({
      toolCalls: [{ name: "nca", input: { dataset: "theophylline" } }],
      stopReason: "tool_calls",
    });
  });

  it("refreshes an expiring token before the request and keeps the replacement", async () => {
    const { chatgpt, store, turn } = await signedIn();
    await expireSavedToken(store);
    chatgpt.expireAccessTokens();

    await turn();

    expect(chatgpt.callsTo("/oauth/token").at(-1)?.form).toEqual({
      grant_type: "refresh_token",
      client_id: ISSUED_CLIENT_ID,
      refresh_token: "refresh-1",
      resource: "https://api.openai.com/v1",
    });
    expect(chatgpt.callsTo("/v1/responses").at(-1)?.authorization).toBe("Bearer access-2");
    expect((await savedChatGPT(store))?.tokens).toMatchObject({
      accessToken: "access-2",
      refreshToken: "refresh-2",
    });
  });

  it("refreshes once and retries when OpenAI rejects the token", async () => {
    const { chatgpt, open } = await signedIn();
    const connection = await open();
    chatgpt.expireAccessTokens();

    const { turn } = await collect(connection.streamTurn(ask([QUESTION])));

    expect(turn.stopReason).toBe("tool_calls");
    expect(chatgpt.callsTo("/v1/responses").map((call) => call.authorization)).toEqual([
      "Bearer access-1",
      "Bearer access-2",
    ]);
  });

  it("refreshes once for connections in two processes at the same time", async () => {
    const { chatgpt, store, file, turn } = await signedIn();
    await expireSavedToken(store);
    chatgpt.expireAccessTokens();

    // Separate stores on one file stand for two pk-harness processes.
    await Promise.all([turn(), turn(fileCredentialStore(file))]);

    expect(
      chatgpt.callsTo("/oauth/token").filter((call) => call.form["grant_type"] === "refresh_token"),
    ).toHaveLength(1);
  });

  it("asks the user to sign in again when the refresh token is no longer accepted", async () => {
    const { chatgpt, store, turn } = await signedIn({ refresh: "invalid_grant" });
    await expireSavedToken(store);
    chatgpt.expireAccessTokens();

    await expect(turn()).rejects.toMatchObject({
      kind: "auth",
      message: expect.stringMatching(/pkh login chatgpt/) as string,
    });
    const credential = await savedChatGPT(store);
    expect(credential?.tokens).toBeUndefined();
    expect(credential?.registration?.clientId).toBe(ISSUED_CLIENT_ID);
  });

  it("forgets the tokens when OpenAI refuses even a freshly refreshed one", async () => {
    const { store, turn } = await signedIn({ disconnected: true });

    await expect(turn()).rejects.toMatchObject({
      kind: "auth",
      message: expect.stringMatching(/pkh login chatgpt/) as string,
    });
    expect((await savedChatGPT(store))?.tokens).toBeUndefined();
  });

  it("keeps the tokens when the sign-in service cannot be reached", async () => {
    const { chatgpt, store, turn } = await signedIn({ refresh: "unreachable" });
    await expireSavedToken(store);
    chatgpt.expireAccessTokens();

    await expect(turn()).rejects.toMatchObject({
      kind: "connection",
      retryable: true,
    });
    expect((await savedChatGPT(store))?.tokens?.refreshToken).toBe("refresh-1");
  });

  it("prefers an OpenAI API key to the ChatGPT sign-in", async () => {
    const { chatgpt, store } = await signedIn();

    const connection = await connect(
      { provider: "openai" },
      { env: { OPENAI_API_KEY: "sk-test" }, credentials: store, transport: chatgpt.transport },
    );

    expect(connection.info.credential).toBe("api_key");
  });
});
