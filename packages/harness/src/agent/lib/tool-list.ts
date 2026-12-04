// The Agent's tool list: core's Tools as provider tool definitions (D19).
import type { Tool, ToolRegistry } from "@pkh/core";
import type { ToolDefinition } from "../../providers/index.ts";

/** Each Tool's name, description and input JSON Schema, in the registry's order. */
export function toolDefinitions(tools: ToolRegistry): ToolDefinition[] {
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
