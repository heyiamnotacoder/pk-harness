import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fileCredentialStore, type CredentialStore } from "../credentials.ts";
import { signInWithChatGPT, signOut } from "../login.ts";
import {
  ACCOUNT,
  ALL_SCOPES,
  fakeChatGPT,
  ISSUED_CLIENT_ID,
  savedChatGPT,
  type BrowserBehaviour,
  type FakeChatGPT,
  type FakeChatGPTOptions,
} from "./fake-chatgpt.ts";

async function setUp(options: FakeChatGPTOptions = {}) {
  const file = join(
    await mkdtemp(join(tmpdir(), "pkh-chatgpt-")),
    "pk-harness",
    "credentials.json",
  );
  return { file, store: fileCredentialStore(file), chatgpt: fakeChatGPT(options) };
}

function signIn(
  store: CredentialStore,
  chatgpt: FakeChatGPT,
  extra: { browser?: BrowserBehaviour; newAccount?: boolean; timeoutMs?: number } = {},
) {
  return signInWithChatGPT({
    credentials: store,
    transport: chatgpt.transport,
    openBrowser: (url) => chatgpt.browser(url, extra.browser),
    port: 0,
    ...(extra.newAccount === undefined ? {} : { newAccount: extra.newAccount }),
    ...(extra.timeoutMs === undefined ? {} : { timeoutMs: extra.timeoutMs }),
  });
}

function params(url: URL | undefined): Record<string, string> {
  return Object.fromEntries(url?.searchParams ?? []);
}

describe("Sign in with ChatGPT", () => {
  it("registers pk-harness on first sign-in and stores the tokens owner-only", async () => {
    const { file, store, chatgpt } = await setUp();

    const account = await signIn(store, chatgpt);

    expect(account).toEqual({ subject: ACCOUNT.subject, email: ACCOUNT.email });
    const authorize = chatgpt.authorizations[0];
    expect(`${authorize?.origin ?? ""}${authorize?.pathname ?? ""}`).toBe(
      "https://auth.openai.com/api/accounts/authorize",
    );
    const sent = params(authorize);
    expect(sent).toMatchObject({
      client_id: "dynamic_agent_client",
      agent_name_hint: "pk-harness",
      response_type: "code",
      scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
      resource: "https://api.openai.com/v1",
      code_challenge_method: "S256",
    });
    expect(sent["ext_agent_host_id"]).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
    expect(sent["redirect_uri"]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    expect(sent["state"]).toMatch(/^[\w-]{32,}$/);
    expect(sent["nonce"]).toMatch(/^[\w-]{32,}$/);

    // The fake checks the PKCE verifier against the challenge.
    expect(chatgpt.callsTo("/oauth/token")[0]?.form).toMatchObject({
      grant_type: "authorization_code",
      client_id: ISSUED_CLIENT_ID,
      redirect_uri: sent["redirect_uri"],
      resource: "https://api.openai.com/v1",
    });

    expect(await store.read("chatgpt")).toEqual({
      type: "chatgpt",
      hostId: sent["ext_agent_host_id"],
      registration: { clientId: ISSUED_CLIENT_ID, subject: ACCOUNT.subject, email: ACCOUNT.email },
      tokens: {
        accessToken: "access-1",
        refreshToken: "refresh-1",
        scopes: ALL_SCOPES,
        expiresAt: expect.any(String) as string,
      },
    });
    if (process.platform !== "win32") {
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    }
  });

  it("signs in again with the issued client and the same host", async () => {
    const { store, chatgpt } = await setUp();
    await signIn(store, chatgpt);

    await signIn(store, chatgpt);
    await signIn(store, chatgpt, { newAccount: true });

    const [first, again, fresh] = chatgpt.authorizations.map(params);
    expect(again).toMatchObject({
      client_id: ISSUED_CLIENT_ID,
      ext_agent_host_id: first?.["ext_agent_host_id"],
      login_hint: ACCOUNT.email,
    });
    expect(again).not.toHaveProperty("agent_name_hint");
    expect(again?.["state"]).not.toBe(first?.["state"]);
    // A different ChatGPT account registers anew, from the same host, ending the old session.
    expect(fresh).toMatchObject({
      client_id: "dynamic_agent_client",
      ext_agent_host_id: first?.["ext_agent_host_id"],
    });
    expect(chatgpt.callsTo("/oauth/revoke").map((call) => call.form["token"])).toEqual([
      "refresh-2",
    ]);
  });

  it("ignores an answer meant for another sign-in and keeps waiting", async () => {
    const { store, chatgpt } = await setUp();

    await expect(
      signIn(store, chatgpt, { browser: { wrongState: true }, timeoutMs: 300 }),
    ).rejects.toThrow(/did not come back in time/);
    expect(chatgpt.callsTo("/oauth/token")).toEqual([]);
  });

  it.each<[string, BrowserBehaviour, FakeChatGPTOptions, RegExp]>([
    ["a declined sign-in", { deny: true }, {}, /declined/],
    [
      "an ID token for another sign-in",
      {},
      { idTokenClaims: (c) => ({ ...c, nonce: "x" }) },
      /ID token/,
    ],
    ["an ID token OpenAI did not sign", {}, { forgeIdToken: true }, /ID token/],
  ])("rejects %s and stores no tokens", async (_case, browser, options, message) => {
    const { store, chatgpt } = await setUp(options);

    await expect(signIn(store, chatgpt, { browser })).rejects.toThrow(message);

    const saved = await savedChatGPT(store);
    expect(saved?.tokens).toBeUndefined();
    if (browser.deny) {
      expect(chatgpt.callsTo("/oauth/token")).toEqual([]);
    } else {
      // The client OpenAI issued is kept for the next attempt.
      expect(saved?.registration).toEqual({ clientId: ISSUED_CLIENT_ID });
    }
  });

  it("rejects a returning sign-in that comes back with another client", async () => {
    const { store, chatgpt } = await setUp();
    await signIn(store, chatgpt);

    await expect(
      signIn(store, chatgpt, { browser: { callbackClientId: "oaiapp_someone_else" } }),
    ).rejects.toThrow(/another client/);
    expect((await savedChatGPT(store))?.registration?.clientId).toBe(ISSUED_CLIENT_ID);
  });

  it("asks for consent again after the user withheld ChatGPT plan use", async () => {
    const withheld = ALL_SCOPES.filter((scope) => scope !== "chatgpt.tokens.use.direct");
    const { file, chatgpt } = await setUp({ grantedScopes: withheld });
    const store = fileCredentialStore(file);

    await expect(signIn(store, chatgpt)).rejects.toThrow(/pkh login openai/);
    expect(await store.read("chatgpt")).toMatchObject({
      registration: { clientId: ISSUED_CLIENT_ID, planUsageDeclined: true },
    });
    expect((await savedChatGPT(store))?.tokens).toBeUndefined();

    await expect(signIn(store, chatgpt)).rejects.toThrow();
    expect(params(chatgpt.authorizations[1])).toMatchObject({
      client_id: ISSUED_CLIENT_ID,
      prompt: "consent",
    });
  });
});

describe("pkh logout chatgpt", () => {
  it("revokes the session and forgets the tokens, keeping the registration", async () => {
    const { file, store, chatgpt } = await setUp();
    await signIn(store, chatgpt);

    expect(await signOut("chatgpt", { credentials: store, transport: chatgpt.transport })).toEqual({
      removed: true,
      revoked: true,
    });

    expect(chatgpt.callsTo("/oauth/revoke")[0]?.form).toEqual({
      token: "refresh-1",
      token_type_hint: "refresh_token",
      client_id: ISSUED_CLIENT_ID,
    });
    const saved = await savedChatGPT(store);
    expect(saved).toMatchObject({ registration: { clientId: ISSUED_CLIENT_ID } });
    expect(saved?.tokens).toBeUndefined();
    expect(await readFile(file, "utf8")).not.toMatch(/refresh-1|access-1/);
  });

  it("forgets the tokens even when OpenAI cannot confirm the revocation", async () => {
    const { store, chatgpt } = await setUp({ revoke: "server_error" });
    await signIn(store, chatgpt);

    expect(await signOut("chatgpt", { credentials: store, transport: chatgpt.transport })).toEqual({
      removed: true,
      revoked: false,
    });
    expect((await savedChatGPT(store))?.tokens).toBeUndefined();
    expect(chatgpt.callsTo("/oauth/revoke").length).toBeGreaterThan(1);
  });
});
