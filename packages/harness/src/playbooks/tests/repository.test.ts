// The repository's own Playbooks (playbooks/): they load, and each version
// names one text, since a transcript records a Playbook by its version (D33).
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { loadPlaybooks } from "../index.ts";

const folder = fileURLToPath(new URL("../../../../../playbooks/", import.meta.url));

/**
 * Each released Playbook version's hash. When this fails after an intended
 * change to a Playbook, bump its version and add the new hash; never change
 * the hash recorded for a version already released.
 */
const released: Record<string, string> = {
  "nca@1.0.0": "488c8c195f8fd6fd3e56c2209ab698c2ef9c2dbbf9bfa3521923bbd1e0e03ba0",
  "nca@1.1.0": "aeedcb6ba8e8a13aaee2e9a89c5ef9a4f14d8ab0c8732932effd56f7bd9eea57",
  "nca@1.2.0": "aa6c9580fa35ebfb0b8a37f2bb459ec967ff68088eb16eb14e1bb8207fde3a45",
};

test("each Playbook changes only with a new version", async () => {
  const playbooks = await loadPlaybooks(folder);

  expect(playbooks.catalogue.map((entry) => entry.name)).toContain("nca");
  for (const { name, version } of playbooks.catalogue) {
    const playbook = playbooks.get(name);
    const hash = createHash("sha256")
      .update(JSON.stringify([playbook?.description, playbook?.text]))
      .digest("hex");
    expect(released[`${name}@${version}`], `${name}@${version}`).toBe(hash);
  }
});
