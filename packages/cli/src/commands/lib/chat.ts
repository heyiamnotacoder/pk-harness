// `pkh` with no command: open the chat with the Agent in the Project around
// the current folder. Wiring only: the connection comes from `providers`, the
// session from `agent`, the screen from the chat module.
import { parseArgs } from "node:util";
import { createRunner, openProject, tools } from "@pkh/core";
import {
  chooseConnection,
  connect,
  fileSettingsStore,
  openSession,
  type Settings,
} from "@pkh/harness";
import { runChat } from "../../chat/index.ts";
import type { CliIo } from "./io.ts";
import { UsageError } from "./usage.ts";

/** Until the versioned system prompt of the conversation module (M2-6) takes its place. */
const INTERIM_SYSTEM_PROMPT = `You are the Agent of pk-harness, a pharmacokinetics workbench. You work on the user's Project only through the Tools you are given. Every number you report must come from a Tool's Run: never calculate, estimate or invent one, and say which Run each number comes from. When no Tool can answer, say so.`;

export async function chat(args: readonly string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      provider: { type: "string" },
      "language-model": { type: "string" },
      "base-url": { type: "string" },
      "spending-limit": { type: "string" },
    },
  });
  const spendingLimit = parseSpendingLimit(values["spending-limit"]);

  const project = await openProject(io.cwd);
  if (io.terminal === undefined) {
    io.stderr(
      "The chat needs an interactive terminal. To run a Tool without it, use pkh <command> (see pkh --help).\n",
    );
    return 1;
  }

  const store = fileSettingsStore();
  let settings: Settings;
  try {
    settings = await store.read();
  } catch (error) {
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
  const config = chooseConnection(
    {
      ...(values.provider === undefined ? {} : { provider: values.provider }),
      ...(values["language-model"] === undefined
        ? {}
        : { languageModel: values["language-model"] }),
      ...(values["base-url"] === undefined ? {} : { baseURL: values["base-url"] }),
    },
    settings.connection,
  );
  // The user's price overrides reach the connection, and so the cost line.
  const connection = await connect(config, { settings });
  // Remembered outside every Project, so the next `pkh` opens the same one.
  await store.write({ ...settings, connection: config });

  const runner = createRunner();
  try {
    const session = openSession({
      project,
      connection,
      runner,
      tools,
      system: INTERIM_SYSTEM_PROMPT,
      ...(spendingLimit === undefined ? {} : { spendingLimit }),
    });
    await runChat({ session, connection: connection.info, projectRoot: project.root }, io.terminal);
  } finally {
    await runner.close();
  }
  return 0;
}

function parseSpendingLimit(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const limit = Number(value);
  if (value.trim() === "" || !Number.isFinite(limit) || limit <= 0) {
    throw new UsageError(
      `--spending-limit takes a positive amount in US dollars, such as --spending-limit 2.50; got "${value}".`,
    );
  }
  return limit;
}
