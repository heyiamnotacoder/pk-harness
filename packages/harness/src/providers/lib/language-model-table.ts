// Facts kept per service and language model, such as prices and context windows.

/**
 * Values by service and language model. The language model `*` stands for any
 * language model of the service that has no entry of its own.
 */
export type LanguageModelTable<T> = Readonly<Record<string, Readonly<Record<string, T>>>>;

/** The first table's value for the language model, else `null`. */
export function lookUp<T>(
  tables: readonly LanguageModelTable<T>[],
  service: string,
  languageModel: string,
): T | null {
  for (const table of tables) {
    const values = Object.hasOwn(table, service) ? table[service] : undefined;
    if (values === undefined) continue;
    const value = Object.hasOwn(values, languageModel) ? values[languageModel] : values["*"];
    if (value !== undefined) return value;
  }
  return null;
}
