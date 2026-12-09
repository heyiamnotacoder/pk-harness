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
  "covariates@1.0.0": "05132cbbab31f40598f859eab97b6f7e4411ab6ebcfc7a26d4e7bad8bfff75b3",
  "dose-individualization@1.0.0":
    "b6345b282aa5d6a7fd6334a6d04e1e8e164726ed9d8f601b0580064c87ad71df",
  "dose-individualization@1.1.0":
    "a17b0c5267e72aab7dce13f532a89f440192cf23e151db82dd9a42c4b9120479",
  "import@1.0.0": "27bafde95ca354709a3349ce39e387a139ba0757a3f2ee26902041ce243e83c6",
  "import@1.1.0": "c7addfa2b1d97ba34d49d1d694aadc62020fbcbd8f66748a07c346fc87a61ecd",
  "model-building@1.0.0": "64dc991c7de8a266cc84fedfb9f565693df2ab890609f82b5075e42e56526739",
  "model-building@1.1.0": "e52c77979c561e518615dd69790159850537fbd917b952f62b00845185780668",
  "nca@1.0.0": "488c8c195f8fd6fd3e56c2209ab698c2ef9c2dbbf9bfa3521923bbd1e0e03ba0",
  "nca@1.1.0": "aeedcb6ba8e8a13aaee2e9a89c5ef9a4f14d8ab0c8732932effd56f7bd9eea57",
  "nca@1.2.0": "28ecb8e486c40226cd92bcbf2d45ff8d8d578411a8d8514d8d5014954e59f411",
  "nca@1.3.0": "24e21b121f2c0388fac4d11c66b5f0b64cda24c8c272c44ee74f84a5e96b68b2",
  "nca@1.4.0": "f4830ff7116edf7a5dda298c230736af0665516345b19f8d988c2a03825b95f3",
  "nca@1.5.0": "fc992f21b815549ddf1c83b996932d6e7e8f92c7e60733063ca91a6d0a0c7ecd",
  "regimen-simulation@1.0.0": "1f2c0e2fd9fd39680db6d6f8f0c2318bb643873441acf18b4475fb5612896ccb",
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
