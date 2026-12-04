// The user's pk-harness settings: one file in the user's configuration
// directory, next to the credentials and outside every Project.
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { configDirectory, readJsonFile, writePrivateJsonFile } from "./lib/config-files.ts";
import type { Price } from "./contract.ts";
import type { PriceTable } from "./lib/prices.ts";

const price = z
  .object({
    input: z.number().nonnegative(),
    output: z.number().nonnegative(),
    cacheRead: z.number().nonnegative(),
    cacheWrite: z.number().nonnegative(),
  })
  .strict() satisfies z.ZodType<Price>;

const settingsFile = z.object({
  version: z.literal(1),
  /** Prices by service and language model (`*` for any), taking precedence over the built-in ones. */
  prices: z.record(z.string(), z.record(z.string(), price)).optional(),
});

/** The user's settings. The terminal chat (M2-5) adds the last provider and language model. */
export interface Settings {
  readonly prices?: PriceTable;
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
      const { prices } = parsed.data;
      return prices === undefined ? {} : { prices };
    },
    async write(settings) {
      await writePrivateJsonFile(file, { version: 1, ...settings });
    },
  };
}
