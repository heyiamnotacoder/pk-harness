// Recorded HTTP exchanges for provider tests. By default a cassette replays its
// fixture and captures the request the connection sent, so a test checks both
// directions with no network. With PKH_RECORD=1 (and real API keys in the
// environment) it calls the live service instead and rewrites the fixture.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Transport } from "../index.ts";

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

export interface Exchange {
  /** Where the response came from: a live recording, or written by hand from the vendor's documented wire format. */
  readonly source: string;
  readonly request: RecordedRequest;
  readonly response: {
    readonly status: number;
    readonly contentType: string;
    /** The response body, one entry per line. */
    readonly body: readonly string[];
  };
}

export interface Cassette {
  readonly transport: Transport;
  /** The fixture's recorded request (when recording, the one just sent). */
  recorded(): RecordedRequest;
  /** The request the connection actually sent. */
  sent(): RecordedRequest;
}

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const recording = process.env["PKH_RECORD"] === "1";

export async function cassette(name: string): Promise<Cassette> {
  const file = join(FIXTURES, `${name}.json`);
  const exchange = recording ? undefined : (JSON.parse(await readFile(file, "utf8")) as Exchange);
  let sent: RecordedRequest | undefined;

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.text();
    sent = {
      method: request.method,
      path: url.pathname,
      body: text === "" ? null : (JSON.parse(text) as unknown),
    };
    if (exchange !== undefined) {
      return new Response(exchange.response.body.join("\n"), {
        status: exchange.response.status,
        headers: { "content-type": exchange.response.contentType },
      });
    }
    const live = await globalThis.fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: text === "" ? null : text,
      ...(init?.signal ? { signal: init.signal } : {}),
    });
    const body = await live.text();
    const recorded: Exchange = {
      source: `recorded from ${url.host} on ${new Date().toISOString().slice(0, 10)}`,
      request: sent,
      response: {
        status: live.status,
        contentType: live.headers.get("content-type") ?? "",
        body: body.split("\n"),
      },
    };
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify(recorded, null, 2)}\n`);
    return new Response(body, { status: live.status, headers: live.headers });
  };

  function sentRequest(): RecordedRequest {
    if (sent === undefined) throw new Error(`No request was sent for cassette ${name}.`);
    return sent;
  }

  return {
    transport: { fetch, maxRetries: 0 },
    recorded: () => exchange?.request ?? sentRequest(),
    sent: sentRequest,
  };
}
