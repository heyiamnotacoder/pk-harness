// What a Tool says the Agent may see: its view, and the images it may be shown.
import { expect, test } from "vitest";
import { z } from "zod";
import { defineTool, ToolOutputError } from "../index.ts";

const definition = {
  description: "Draws plots.",
  version: "1.0.0",
  input: z.object({}),
  output: z.object({ plots: z.array(z.string()) }),
  execute: () => Promise.resolve({ output: { plots: [] }, summary: "Drew nothing" }),
  agentView: () => ({}),
};

test("a Tool lists the Run's images the Agent may be shown, from validated output", () => {
  const plots = defineTool({
    ...definition,
    name: "plots",
    agentImages: (output) => output.plots.map((name) => `${name}.png`),
  });
  expect(plots.agentImages({ plots: ["vpc", "residuals"] })).toEqual(["vpc.png", "residuals.png"]);
  expect(() => plots.agentImages({ plots: "vpc" })).toThrow(ToolOutputError);
});

test("a Tool that lists no images shows the Agent none", () => {
  expect(defineTool({ ...definition, name: "quiet" }).agentImages({ plots: ["vpc"] })).toEqual([]);
});
