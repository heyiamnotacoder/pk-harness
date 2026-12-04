// The Agent's tool list: core's Tools as provider tool definitions (D19), and
// the harness actions the Permission Mode allows.
import type { Tool, ToolRegistry } from "@pkh/core";
import type { PermissionMode } from "../../policy/index.ts";
import type { ToolDefinition } from "../../providers/index.ts";
import { runShellDefinition } from "./shell.ts";

/** The tool list for each Permission Mode: the Tools in the registry's order, then run_shell in Open mode. */
export function toolLists(tools: ToolRegistry): Record<PermissionMode, readonly ToolDefinition[]> {
  const definitions = toolDefinitions(tools);
  return { strict: definitions, open: [...definitions, runShellDefinition] };
}

/** Each Tool's name, description and input JSON Schema, in the registry's order. */
function toolDefinitions(tools: ToolRegistry): ToolDefinition[] {
  return tools.list().map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: inputSchema(tool),
  }));
}

function inputSchema(tool: Tool): Record<string, unknown> {
  const schema = tool.jsonSchema.input;
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    throw new Error(`The Tool "${tool.name}" has no JSON Schema object for its input.`);
  }
  // The dialect marker is noise to the language model and some services reject it.
  return Object.fromEntries(Object.entries(schema).filter(([key]) => key !== "$schema"));
}
