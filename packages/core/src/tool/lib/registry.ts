import type { Tool } from "./contract.ts";

/** The Tools available to every way in: the CLI, the Agent and the MCP adapter. */
export interface ToolRegistry {
  get(name: string): Tool | undefined;
  list(): readonly Tool[];
}

export function createToolRegistry(tools: readonly Tool[]): ToolRegistry {
  const byName = new Map<string, Tool>();
  for (const tool of tools) {
    if (byName.has(tool.name)) throw new Error(`Two Tools are named "${tool.name}".`);
    byName.set(tool.name, tool);
  }
  return {
    get: (name) => byName.get(name),
    list: () => [...byName.values()],
  };
}
