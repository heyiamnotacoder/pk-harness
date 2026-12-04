// The versioned system prompt: ADR-0001, the data boundary, the Permission
// Mode and the Playbook catalogue.
import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import type { PlaybookEntry } from "../../playbooks/index.ts";
import { SYSTEM_PROMPT_VERSION, systemPrompt } from "../index.ts";

const catalogue: PlaybookEntry[] = [
  { name: "model-building", description: "Build a Population PK Model.", version: "1.0.0" },
  { name: "nca", description: "Non-compartmental analysis of a Dataset.", version: "1.2.0" },
];

describe("the system prompt", () => {
  test("carries its version", () => {
    expect(systemPrompt({ playbooks: catalogue, permissionMode: "strict" }).version).toBe(
      SYSTEM_PROMPT_VERSION,
    );
  });

  test("lists each Playbook by name and description, and says how to read one", () => {
    const { text } = systemPrompt({ playbooks: catalogue, permissionMode: "strict" });

    expect(text).toContain("- nca: Non-compartmental analysis of a Dataset.");
    expect(text).toContain("- model-building: Build a Population PK Model.");
    expect(text).toContain("read_playbook");
  });

  test("says when there are no Playbooks", () => {
    const { text } = systemPrompt({ playbooks: [], permissionMode: "strict" });

    expect(text).toMatch(/No Playbooks are available/);
    expect(text).not.toContain("read_playbook");
  });

  test("states ADR-0001 and the data boundary", () => {
    const { text } = systemPrompt({ playbooks: catalogue, permissionMode: "strict" });

    expect(text).toMatch(/never calculate/i);
    expect(text).toMatch(/cite the Run/i);
    expect(text).toMatch(/never see the Dataset's rows/i);
  });

  test("states the Permission Mode", () => {
    const strict = systemPrompt({ playbooks: catalogue, permissionMode: "strict" }).text;
    const open = systemPrompt({ playbooks: catalogue, permissionMode: "open" }).text;

    expect(strict).toMatch(/Permission Mode is Strict/);
    expect(strict).not.toContain("run_shell");
    expect(open).toMatch(/Permission Mode is Open/);
    expect(open).toContain("run_shell");
  });

  // A transcript names the prompt by its version alone (D33), so the text must
  // not change without a new version. When this fails after an intended change
  // to the prompt, bump SYSTEM_PROMPT_VERSION and add its hash below; never
  // change the hash recorded for a version already released.
  test("changes only with a new version", () => {
    const released: Record<string, string> = {
      "1.0.0": "491afcd0a58c222ccae60472eaf5b3f64cf66d1ba346aa0755bedc88dd9bced3",
    };
    const hash = createHash("sha256")
      .update(systemPrompt({ playbooks: catalogue, permissionMode: "strict" }).text)
      .update(systemPrompt({ playbooks: catalogue, permissionMode: "open" }).text)
      .update(systemPrompt({ playbooks: [], permissionMode: "strict" }).text)
      .digest("hex");

    expect(released[SYSTEM_PROMPT_VERSION]).toBe(hash);
  });
});
