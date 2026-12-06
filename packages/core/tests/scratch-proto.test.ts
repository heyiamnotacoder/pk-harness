import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { createRunner, initProject } from "@pkh/core";
import { simulate, TWO_COMPARTMENT_IV } from "./fit-model-fixtures.ts";

test("proto", async () => {
  const runner = createRunner({});
  const dir = "/tmp/claude-0/-home-user/debdbf9d-79ce-53a5-893d-ae7f49e5106c/scratchpad/proj";
  const project = await initProject(dir);
  const file = await simulate(TWO_COMPARTMENT_IV);
  await runner.run(project, "import-dataset", { file, origin: "simulated", units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" }, route: "iv-bolus" });
  for (const c of [2, 1]) {
    const r = await runner.run(project, "fit-model", { model: { format: 1, structure: { compartments: c, elimination: "linear" },
      parameters: c === 2 ? { CL: { variability: {} }, VC: { variability: {} }, Q: {}, VP: {} } : { CL: { variability: {} }, VC: { variability: {} } },
      residualError: { type: "proportional" } } });
    console.log(r.status, r.summary, r.error);
  }
  await runner.close();
}, 300000);
