// A scripted model-building conversation through the real Tool runner with
// real R and the repository's Playbooks (M3-6): the Agent reads the
// model-building Playbook, then follows its steps (Dataset Profile and NCA
// first, a base Model, its diagnosis, a derived Model, its diagnosis, the
// comparison, the selection the user approves, and the Population PK report
// with the Agent's narrative), in the order the Playbook gives them.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRunner, initProject, tools, type RunRecord, type ToolRunner } from "@pkh/core";
import { afterAll, describe, expect, inject, test } from "vitest";
import { loadPlaybooks } from "../../playbooks/index.ts";
import { openSession } from "../index.ts";
import { answering, drain, scriptedConnection } from "./scripted.ts";

const playbookFolder = fileURLToPath(new URL("../../../../../playbooks/", import.meta.url));

/** Theophylline, public; source in benchmarks/datasets/README.md. */
const theophylline = fileURLToPath(
  new URL("../../../../../benchmarks/datasets/theophylline.csv", import.meta.url),
);

const base = {
  format: 1,
  label: "base",
  structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
  parameters: { CL: { variability: {} }, VC: { variability: {} }, KA: {} },
  residualError: { type: "proportional" },
};

const combined = { ...base, label: "combined error", residualError: { type: "combined" } };

const lag = {
  ...base,
  label: "absorption lag",
  structure: { ...base.structure, lag: true },
  parameters: { ...base.parameters, TLAG: {} },
};

/** The Tools the conversation calls, in order, after reading the Playbook. */
const STEPS = [
  "profile-dataset",
  "nca",
  "fit-model",
  "fit-models",
  "diagnose-model",
  "diagnose-model",
  "compare-models",
  "select-model",
  "report",
] as const;

/** The Agent's answer: it names Runs by what they did, and quotes no number. */
const ANSWER =
  "The combined-error Model is now the Current Model, and its Population PK report is in the reports folder.";

describe.runIf(inject("fitAvailable"))("a model-building conversation", () => {
  let runner: ToolRunner | undefined;
  afterAll(async () => {
    await runner?.close();
  });

  test("reads the model-building Playbook, then follows it through fit, diagnose, compare, select and report", async () => {
    const cache = await mkdtemp(join(tmpdir(), "pkh-model-cache-"));
    const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-agent-models-")));
    runner = createRunner({ r: { env: { ...process.env, PKH_MODEL_CACHE: cache } } });
    // Runs: 0001 import, 0002 Profile, 0003 NCA, 0004 base fit, 0005 two
    // Candidate Models derived from it, 0006 and 0007 diagnoses of the base
    // and of the combined-error candidate, 0008 comparison, 0009 selection,
    // 0010 report.
    const connection = scriptedConnection([
      {
        toolCalls: [
          {
            name: "import-dataset",
            input: {
              file: theophylline,
              origin: "public",
              units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
              route: "extravascular",
            },
          },
        ],
      },
      { toolCalls: [{ name: "read_playbook", input: { name: "model-building" } }] },
      { toolCalls: [{ name: "profile-dataset", input: {} }] },
      { toolCalls: [{ name: "read_playbook", input: { name: "nca" } }] },
      { toolCalls: [{ name: "nca", input: {} }] },
      { toolCalls: [{ name: "fit-model", input: { model: base } }] },
      {
        toolCalls: [
          {
            name: "fit-models",
            input: {
              candidates: [
                { name: "lag", model: lag },
                { name: "combined", model: combined },
              ],
              basedOn: "0004",
            },
          },
        ],
      },
      {
        toolCalls: [
          { name: "diagnose-model", input: { model: "0004", vpc: { simulations: 100 } } },
        ],
      },
      {
        toolCalls: [
          { name: "diagnose-model", input: { model: "0005/combined", vpc: { simulations: 100 } } },
        ],
      },
      {
        toolCalls: [{ name: "compare-models", input: { first: "0004", second: "0005/combined" } }],
      },
      {
        toolCalls: [
          {
            name: "select-model",
            input: {
              model: "0005/combined",
              reason: "The user chose the combined residual error after the comparison.",
            },
          },
        ],
      },
      {
        toolCalls: [
          {
            name: "report",
            input: {
              model: "0005/combined",
              diagnosis: "0007",
              selection: "0009",
              narrative: {
                summary: "A one-compartment Model with first-order absorption describes the data.",
                modelBuilding:
                  "An absorption lag and a combined residual error were tried on the base Model; the user chose the combined error.",
              },
            },
          },
        ],
      },
      { text: ANSWER },
    ]);
    const playbooks = await loadPlaybooks(playbookFolder);
    const session = openSession({ project, connection, runner, tools, playbooks });

    // The user confirms the import, which replaces the Dataset, and the
    // selection, which changes the Current Model.
    const events = await drain(
      session,
      "Build a Population PK Model of theophylline and report it.",
      answering(session, "allow"),
    );
    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "end" });
    expect(events.filter((event) => event.type === "misbehaviour")).toEqual([]);

    const playbook = playbooks.get("model-building");
    if (playbook === undefined) throw new Error("The repository has no model-building Playbook.");
    expect(connection.requests[0]?.system).toContain(`- model-building: ${playbook.description}`);
    expect(session.playbooksRead).toEqual([
      { name: "model-building", version: playbook.version },
      { name: "nca", version: playbooks.get("nca")?.version },
    ]);

    const finished = events.flatMap((event) =>
      event.type === "tool_call_finished" ? [event.name] : [],
    );
    expect(finished).toEqual([
      "import-dataset",
      "read_playbook",
      "profile-dataset",
      "read_playbook",
      ...STEPS.slice(1),
    ]);
    const asked = events.flatMap((event) =>
      event.type === "approval_requested" && event.request.kind === "action"
        ? [event.request.action.name]
        : [],
    );
    expect(asked).toEqual(["import-dataset", "select-model"]);

    const runs: RunRecord[] = await project.listRuns();
    expect(runs.map((run) => [run.tool.name, run.status])).toEqual(
      ["import-dataset", ...STEPS].map((name) => [name, "succeeded"]),
    );
    expect(await project.readText("reports/poppk-0005-combined.html")).toContain(
      '<section class="narrative" data-section="modelBuilding">',
    );
  }, 600_000);

  test("the Playbook takes those steps in that order", async () => {
    const playbook = (await loadPlaybooks(playbookFolder)).get("model-building");
    const text = playbook?.text ?? "";
    // Where each Tool is first named as a step: `name` in backticks.
    const positions = [...new Set(STEPS)].map((name) => text.indexOf(`\`${name}\``));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });
});
