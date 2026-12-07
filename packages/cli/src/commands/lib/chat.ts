// `pkh` with no command: open the chat with the Agent in the Project around
// the current folder. Wiring only: the connection comes from `providers`, the
// session from `agent`, the screen from the chat module.
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  createRunner,
  openProject,
  tools,
  type CovariateSearchPreview,
  type ImportDatasetPreview,
} from "@pkh/core";
import {
  chooseConnection,
  connect,
  fileSettingsStore,
  loadPlaybooks,
  openSession,
  readTranscript,
  type Playbooks,
  type Settings,
} from "@pkh/harness";
import { runChat } from "../../chat/index.ts";
import { formatCovariatePreview, formatImportPreview } from "./format.ts";
import type { CliIo } from "./io.ts";
import { UsageError } from "./usage.ts";

/** The repository's Playbooks; packaging them with the published `pkh` belongs to V1-1. */
const PLAYBOOK_FOLDER = fileURLToPath(new URL("../../../../../playbooks/", import.meta.url));

export async function chat(args: readonly string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      provider: { type: "string" },
      "language-model": { type: "string" },
      "base-url": { type: "string" },
      "spending-limit": { type: "string" },
      resume: { type: "string" },
    },
  });
  const spendingLimit = parseSpendingLimit(values["spending-limit"]);

  const project = await openProject(io.cwd);
  // Read before anything else, so a wrong id fails at once.
  const resume =
    values.resume === undefined ? undefined : await readTranscript(project, values.resume);
  if (io.terminal === undefined) {
    io.stderr(
      "The chat needs an interactive terminal. To run a Tool without it, use pkh <command> (see pkh --help).\n",
    );
    return 1;
  }

  // A malformed Playbook stops here, before signing in, with every problem listed.
  let playbooks: Playbooks;
  try {
    playbooks = await loadPlaybooks(PLAYBOOK_FOLDER);
  } catch (error) {
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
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

  // Warm R (D25): it starts now, with its packages, while the user types.
  const runner = createRunner({ r: { warm: true } });
  try {
    const session = openSession({
      project,
      connection,
      runner,
      tools,
      playbooks,
      ...(spendingLimit === undefined ? {} : { spendingLimit }),
      ...(resume === undefined ? {} : { resume }),
    });
    try {
      await runChat(
        { session, connection: connection.info, projectRoot: project.root, describePreview },
        io.terminal,
      );
    } finally {
      // Commits the transcript with its closing record (D33).
      await session.close();
    }
  } finally {
    await runner.close();
  }
  return 0;
}

/**
 * A Tool's preview as the user reads it before confirming the Agent's call:
 * an import's de-identification preview as `pkh import` shows it (D36), and
 * a covariate search's effects with their reasons (D41).
 */
function describePreview(tool: string, preview: unknown): string | undefined {
  // The session validated the preview against the Tool's own preview schema.
  switch (tool) {
    case "import-dataset":
      return formatImportPreview(preview as ImportDatasetPreview).trimEnd();
    case "covariate-search":
      return formatCovariatePreview(preview as CovariateSearchPreview).trimEnd();
    default:
      return undefined;
  }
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
