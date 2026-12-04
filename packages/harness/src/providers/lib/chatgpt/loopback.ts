// The loopback callback the browser returns to after sign-in. The guide fixes
// the host (127.0.0.1, never localhost) and the path; only the port may vary,
// so the preferred port is tried first and any free one after it.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const PREFERRED_PORT = 1455;
const PATH = "/auth/callback";

const PAGE = (heading: string, text: string) =>
  `<!doctype html><meta charset="utf-8"><title>pk-harness</title>` +
  `<body style="font-family:system-ui;max-width:32rem;margin:4rem auto">` +
  `<h1>${heading}</h1><p>${text}</p></body>`;

export interface Loopback {
  /** The exact redirect URI to send in the authorization request and the code exchange. */
  readonly redirectUri: string;
  /** The callback's query parameters, once the browser arrives. */
  readonly callback: Promise<URLSearchParams>;
  close(): Promise<void>;
}

/**
 * Starts listening; the browser must be opened only after this resolves. Only
 * a callback carrying `state` is delivered: any other request (a stale tab, or
 * another program on this computer) is turned away and the wait goes on.
 */
export async function listenForCallback(
  state: string,
  port: number = PREFERRED_PORT,
): Promise<Loopback> {
  let deliver: (params: URLSearchParams) => void = () => undefined;
  const callback = new Promise<URLSearchParams>((resolve) => {
    deliver = resolve;
  });
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.method !== "GET" || url.pathname !== PATH) {
      response.writeHead(404).end();
      return;
    }
    if (url.searchParams.get("state") !== state) {
      response
        .writeHead(400, { "content-type": "text/html; charset=utf-8", connection: "close" })
        .end(PAGE("Not this sign-in", "This page belongs to another sign-in attempt."));
      return;
    }
    const failed = url.searchParams.has("error");
    response
      .writeHead(200, { "content-type": "text/html; charset=utf-8", connection: "close" })
      .end(
        failed
          ? PAGE("Sign-in did not finish", "Return to your terminal to see why.")
          : PAGE("You can close this tab", "Return to your terminal to continue with pk-harness."),
      );
    deliver(url.searchParams);
  });

  const bound = await listen(server, port).catch((error: unknown) => {
    if (port !== 0 && isAddressInUse(error)) return listen(server, 0);
    throw error;
  });
  return {
    redirectUri: `http://127.0.0.1:${String(bound)}${PATH}`,
    callback,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve((server.address() as AddressInfo).port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

function isAddressInUse(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EADDRINUSE";
}
