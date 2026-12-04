import { parseArgs } from "node:util";
import {
  defaultCredentialsFile,
  loginServices,
  saveApiKey,
  signInWithChatGPT,
  signOut,
  type LoginService,
} from "@pkh/harness";
import { UsageError } from "./import-options.ts";
import type { CliIo } from "./io.ts";

const USAGE_LINK = "https://chatgpt.com/settings/usage";

/** `pkh login <service> [--new-account]`: Sign in with ChatGPT, or save an API key. */
export async function login(args: readonly string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: { "new-account": { type: "boolean" } },
    allowPositionals: true,
    strict: true,
  });
  const service = chosenService("login", positionals);

  if (service.method === "chatgpt") {
    const account = await signInWithChatGPT({
      newAccount: values["new-account"] === true,
      openBrowser: (url) => {
        io.stdout(
          `Continue with ChatGPT in your browser. If it did not open, visit:\n\n  ${url}\n\n`,
        );
        io.openBrowser?.(url);
      },
    });
    io.stdout(
      `Signed in to ChatGPT${account.email === undefined ? "" : ` as ${account.email}`}.\n` +
        "pk-harness now uses your ChatGPT plan for OpenAI whenever no OpenAI API key is set.\n" +
        `See and limit its usage at ${USAGE_LINK}\n`,
    );
    return 0;
  }

  if (values["new-account"] === true) {
    throw new UsageError("--new-account is only for `pkh login chatgpt`.");
  }
  if (io.readSecret === undefined) {
    throw new UsageError("Run `pkh login` in a terminal, or pipe the API key on stdin.");
  }
  await saveApiKey(service.id, await io.readSecret(`API key for ${service.name}: `));
  io.stdout(`Saved the API key for ${service.name} in ${defaultCredentialsFile()}\n`);
  return 0;
}

/** `pkh logout <service>`: forget a saved API key, or sign out of ChatGPT. */
export async function logout(args: readonly string[], io: CliIo): Promise<number> {
  const { positionals } = parseArgs({ args: [...args], allowPositionals: true, strict: true });
  const service = chosenService("logout", positionals);
  const { removed, revoked } = await signOut(service.id);

  if (service.method === "api_key") {
    io.stdout(
      removed
        ? `Removed the saved API key for ${service.name}.\n`
        : `No API key was saved for ${service.name}.\n`,
    );
  } else if (!removed) {
    io.stdout("You were not signed in to ChatGPT.\n");
  } else if (revoked) {
    io.stdout("Signed out of ChatGPT.\n");
  } else {
    io.stdout(
      "Signed out of ChatGPT on this computer, but OpenAI did not confirm the sign-in was ended.\n" +
        "To be sure, disconnect pk-harness under Apps in your ChatGPT settings.\n",
    );
  }
  return 0;
}

function chosenService(command: string, positionals: readonly string[]): LoginService {
  const services = loginServices();
  const names = services.map((service) => service.id).join(", ");
  const [id, ...extra] = positionals;
  if (id === undefined || extra.length > 0) {
    throw new UsageError(`pkh ${command} takes one service: ${names}.`);
  }
  const service = services.find((candidate) => candidate.id === id);
  if (service === undefined) {
    throw new UsageError(`Unknown service "${id}". Choose one of: ${names}.`);
  }
  return service;
}
