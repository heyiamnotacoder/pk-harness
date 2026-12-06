// The Project State summary for model building (D31): the Current Model, the
// Model History and the Current Model's latest Diagnostic Summary, from the
// Project's records and as the Agent may see them.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createToolRegistry,
  defineTool,
  initProject,
  tools as coreTools,
  type FittedModel,
  type Project,
} from "@pkh/core";
import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { projectState } from "../index.ts";

/** Stands in for diagnose-model: the Agent sees the Diagnostic Summary, never the plots' paths. */
const diagnoseModel = defineTool({
  name: "diagnose-model",
  description: "Diagnoses a Model.",
  version: "0.1.0",
  input: z.object({ model: z.string() }),
  output: z.object({ summary: z.object({ cwresMean: z.number() }), plots: z.array(z.string()) }),
  execute: () => Promise.reject(new Error("Not run in this test.")),
  agentView: (output) => ({ summary: output.summary }),
});
/** Stand in for the fitting and selection Tools, whose full outputs these records leave out. */
const standIn = (name: string) =>
  defineTool({
    name,
    description: name,
    version: "0.1.0",
    input: z.unknown(),
    output: z.unknown(),
    execute: () => Promise.reject(new Error("Not run in this test.")),
    agentView: (output) => output,
  });
const tools = createToolRegistry([
  ...coreTools
    .list()
    .filter((tool) => !["fit-model", "select-model", "diagnose-model"].includes(tool.name)),
  standIn("fit-model"),
  standIn("select-model"),
  diagnoseModel,
]);

let project: Project;
beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-state-")));
});

function fitted(overrides: Partial<FittedModel>): FittedModel {
  return {
    label: null,
    description: "One-compartment Model.",
    custom: false,
    basedOn: null,
    datasetFingerprint: "sha256:data",
    estimation: { method: "focei", seed: null },
    blq: null,
    objectiveFunction: 110.25,
    aic: 122.25,
    bic: 140.5,
    estimatedParameters: 6,
    subjects: 20,
    observations: 200,
    ...overrides,
  };
}

async function record(tool: string, fields: { input?: unknown; output?: unknown; error?: string }) {
  return project.recordRun(
    {
      tool: { name: tool, version: "0.1.0" },
      status: fields.error === undefined ? "succeeded" : "failed",
      summary: `${tool} Run`,
      startedAt: "2026-12-06T00:00:00Z",
      finishedAt: "2026-12-06T00:00:01Z",
      input: fields.input ?? {},
      ...(fields.output === undefined ? {} : { output: fields.output }),
      ...(fields.error === undefined ? {} : { error: { message: fields.error } }),
      versions: { pkh: "0.0.0-test", r: null },
      datasetFingerprint: null,
    },
    [],
  );
}

const state = () => projectState({ project, tools, playbooksRead: [], transcriptId: "t" });

describe("the Project State summary", () => {
  test("has no Model section before the first fit", async () => {
    expect(await state()).not.toContain("Model History");
  });

  test("names the Current Model, the Model History and the Current Model's latest Diagnostic Summary", async () => {
    await record("fit-model", { output: { fittedModel: fitted({ label: "base" }) } });
    await record("fit-model", {
      output: { fittedModel: fitted({ basedOn: "0001", objectiveFunction: 100.5 }) },
    });
    await record("fit-model", { input: { basedOn: "0001" }, error: "The fit did not converge." });
    await record("diagnose-model", {
      input: { model: "0002" },
      output: { summary: { cwresMean: 0.25 }, plots: ["runs/0004/vpc.svg"] },
    });
    await record("diagnose-model", {
      input: { model: "0002" },
      output: { summary: { cwresMean: 0.125 }, plots: ["runs/0005/vpc.svg"] },
    });
    await record("diagnose-model", {
      input: { model: "0001" },
      output: { summary: { cwresMean: 9 }, plots: [] },
    });
    await record("select-model", {
      input: { model: "0002", reason: "Lower OFV." },
      output: { model: "0002", previous: null, reason: "Lower OFV.", label: null, description: "" },
    });

    const text = await state();

    expect(text).toContain("Current Model: 0002, chosen in Run 0007 because: Lower OFV.");
    expect(text).toContain(
      '- 0001 "base": One-compartment Model. OFV 110.25, AIC 122.25, BIC 140.5, 6 estimated parameters, focei',
    );
    expect(text).toContain("  - 0002 [CURRENT]: One-compartment Model. OFV 100.5,");
    expect(text).toContain("  - 0003 failed: The fit did not converge.");
    const diagnosis = text.split("\n").find((line) => line.startsWith("Latest Diagnostic Summary"));
    expect(diagnosis).toMatch(/^Latest Diagnostic Summary of the Current Model, Run 0005: /);
    expect(diagnosis).toContain('"result":{"summary":{"cwresMean":0.125}}');
    expect(text).not.toContain("vpc.svg");
  });

  test("says when no Model has been chosen", async () => {
    await record("fit-model", { output: { fittedModel: fitted({}) } });
    const text = await state();
    expect(text).toContain("Current Model: none chosen yet");
    expect(text).not.toContain("Diagnostic Summary");
  });
});

test("keeps the latest Models and the Current Model's line when the history is long", async () => {
  await record("fit-model", { output: { fittedModel: fitted({ label: "root" }) } });
  await record("fit-model", {
    output: { fittedModel: fitted({ basedOn: "0001", label: "chosen" }) },
  });
  await record("select-model", {
    output: { model: "0002", previous: null, reason: "Early pick.", label: null, description: "" },
  });
  for (let i = 0; i < 101; i += 1) {
    await record("fit-model", { output: { fittedModel: fitted({ label: `later ${String(i)}` }) } });
  }

  const text = await state();

  expect(text).toContain('- 0001 "root"');
  expect(text).toContain('  - 0002 "chosen" [CURRENT]');
  expect(text).toContain('"later 100"');
  expect(text).toContain('"later 1":');
  expect(text).not.toContain('"later 0":');
  expect(text).toContain("(1 earlier Models not listed;");
});
