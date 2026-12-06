// The token estimate for services that report no usage (D31).
import { expect, test } from "vitest";
import type { ToolImage } from "../../providers/index.ts";
import { estimateTokens } from "../index.ts";

test("an image counts as one plot's tokens, not as its base64 text", () => {
  const request = (images?: ToolImage[]) => ({
    system: "",
    tools: [],
    messages: [
      {
        role: "tool_results" as const,
        results: [
          { callId: "call_1", content: "{}", isError: false, ...(images ? { images } : {}) },
        ],
      },
    ],
  });
  const image = {
    path: "runs/0002/vpc.png",
    mediaType: "image/png" as const,
    data: "A".repeat(400_000),
  };
  expect(estimateTokens(request([image])) - estimateTokens(request())).toBe(1500);
});
