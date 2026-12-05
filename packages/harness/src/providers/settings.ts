// The user's pk-harness settings: one file in the user's configuration
// directory, next to the credentials and outside every Project.
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { configDirectory, readJsonFile, writePrivateJsonFile } from "./lib/config-files.ts";
import type { Price } from "./contract.ts";
import type { ConnectionConfig } from "./lib/config.ts";
import type { PriceTable } from "./lib/prices.ts";
import type { ContextWindowTable } from "./lib/context-windows.ts";
import { COMPATIBLE_SERVICES, type CompatibleServiceId } from "./lib/services.ts";

const price = z
  .object({
    input: z.number().nonnegative(),
    output: z.number().nonnegative(),
    cacheRead: z.number().nonnegative(),
    cacheWrite: z.number().nonnegative(),
  })
  .strict() satisfies z.ZodType<Price>;

const languageModel = z.string().min(1);
const compatibleServiceIds = Object.keys(COMPATIBLE_SERVICES) as [
  CompatibleServiceId,
  ...CompatibleServiceId[],
];

const connection = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("anthropic"), languageModel: languageModel.optional() }).strict(),
  z.object({ provider: z.literal("openai"), languageModel: languageModel.optional() }).strict(),
  z
    .object({
      provider: z.literal("openai-compatible"),
      service: z.enum(compatibleServiceIds),
      languageModel,
      baseURL: z.url().optional(),
      toolUse: z.enum(["strong", "weak"]).optional(),
    })
    .strict(),
]);

const settingsFile = z.object({
  version: z.literal(1),
  /** Prices by service and language model (`*` for any), taking precedence over the built-in ones. */
  prices: z.record(z.string(), z.record(z.string(), price)).optional(),
  /** Context windows in input tokens by service and language model (`*` for any), over the built-in ones. */
  contextWindows: z.record(z.string(), z.record(z.string(), z.int().positive())).optional(),
  connection: connection.optional(),
});

/** The user's settings. */
export interface Settings {
  readonly prices?: PriceTable;
  /** Context windows, overriding or adding to the built-in ones (compaction, D31). */
  readonly contextWindows?: ContextWindowTable;
  /** The provider and language model of the last chat, used when `pkh` names none. */
  readonly connection?: ConnectionConfig;
}

export interface SettingsStore {
  /** The saved settings; empty when nothing was saved yet. */
  read(): Promise<Settings>;
  write(settings: Settings): Promise<void>;
}

/** `settings.json` in the user's pk-harness configuration directory. */
export function defaultSettingsFile(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  return join(configDirectory(env, platform, home), "settings.json");
}

/** The settings in one JSON file. Writes replace the file atomically. */
export function fileSettingsStore(file: string = defaultSettingsFile()): SettingsStore {
  return {
    async read() {
      const contents = await readJsonFile(file);
      if (contents === undefined) return {};
      const parsed = settingsFile.safeParse(contents);
      if (!parsed.success) {
        throw new Error(
          `${file} is not a pk-harness settings file:\n${z.prettifyError(parsed.error)}`,
        );
      }
      const { prices, contextWindows, connection } = parsed.data;
      return {
        ...(prices === undefined ? {} : { prices }),
        ...(contextWindows === undefined ? {} : { contextWindows }),
        ...(connection === undefined ? {} : { connection: withoutUndefined(connection) }),
      };
    },
    async write(settings) {
      await writePrivateJsonFile(file, { version: 1, ...settings });
    },
  };
}

/** Zod gives absent optional keys as `undefined`; `ConnectionConfig` leaves them out. */
function withoutUndefined(config: z.infer<typeof connection>): ConnectionConfig {
  return Object.fromEntries(
    Object.entries(config).filter(([, value]) => value !== undefined),
  ) as ConnectionConfig;
}
