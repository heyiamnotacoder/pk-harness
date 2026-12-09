// A scripted dose-individualization conversation through the real Tool
// runner, real R, the repository's library and its Playbooks (M5-4, D40):
// the Agent reads the Playbook, the library, then doses one patient from
// every vancomycin Model whose population takes them, and sees whether the
// Models' Dosing Ranges agree; the Playbook hands a disagreement to the user.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRunner, initProject, tools, type ToolRunner } from "@pkh/core";
import { afterAll, describe, expect, inject, test } from "vitest";
import { loadPlaybooks } from "../../playbooks/index.ts";
import { openSession } from "../index.ts";
import { answering, drain, scriptedConnection } from "./scripted.ts";

const playbookFolder = fileURLToPath(new URL("../../../../../playbooks/", import.meta.url));

const at = (day: number, clock: string) => ({ day, clock });
const infusion = { value: 2, unit: "h" };
/** Within both vancomycin Models' populations; two 1 g doses and a trough. */
const patient = {
  inputs: {
    age: { value: 62, unit: "y" },
    sex: "female",
    weight: { value: 68, unit: "kg" },
    serumCreatinine: { value: 88, unit: "umol/L" },
  },
  doses: [
    { amount: { value: 1000, unit: "mg" }, start: at(1, "08:00"), infusionDuration: infusion },
    { amount: { value: 1000, unit: "mg" }, start: at(1, "20:00"), infusionDuration: infusion },
  ],
  levels: [{ concentration: { value: 12, unit: "mg/L" }, time: at(2, "07:30") }],
};

/** The Agent lays out both Models' ranges and asks; it quotes no number of its own. */
const ANSWER =
  "Not for clinical use. Here are both vancomycin Models' Dosing Ranges (Run 0001), each with its source and population. Which would you like to follow?";

describe.runIf(inject("fitAvailable"))("a dose-individualization conversation", () => {
  let runner: ToolRunner | undefined;
  afterAll(async () => {
    await runner?.close();
  });

  test("reads the Playbook and the library, doses from both Models, and sees whether they agree", async () => {
    const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-agent-dose-")));
    runner = createRunner();
    const connection = scriptedConnection([
      { toolCalls: [{ name: "read_playbook", input: { name: "dose-individualization" } }] },
      { toolCalls: [{ name: "published-models", input: { drug: "vancomycin" } }] },
      {
        toolCalls: [
          {
            name: "individualize-dose",
            input: { drug: "vancomycin", patient, intervals: [{ value: 12, unit: "h" }] },
          },
        ],
      },
      { text: ANSWER },
    ]);
    const playbooks = await loadPlaybooks(playbookFolder);
    const session = openSession({ project, connection, runner, tools, playbooks });

    const events = await drain(
      session,
      "Dose vancomycin for this patient.",
      answering(session, "allow"),
    );
    expect(events.filter((event) => event.type === "misbehaviour")).toEqual([]);
    expect(session.playbooksRead).toEqual([
      {
        name: "dose-individualization",
        version: playbooks.get("dose-individualization")?.version,
      },
    ]);

    // What the Agent saw of the dosing Run: both Models, and their disagreement.
    const seen = connection.requests[3]?.messages.at(-1);
    if (seen?.role !== "tool_results") throw new Error("The Agent saw no dosing result.");
    const content = seen.results[0]?.content ?? "";
    expect(seen.results[0]?.isError, content).toBe(false);
    expect(content).toContain("buelga-2005");
    expect(content).toContain("purwonugroho-2012");
    // The Models' own numbers decide whether they agree; the fixture-library tests in core check each case.
    expect(content).toMatch(/The Models (agree on|disagree)/);
  }, 300_000);

  test("the Playbook hands a disagreement to the user and never averages or picks", async () => {
    const text = (await loadPlaybooks(playbookFolder)).get("dose-individualization")?.text ?? "";
    const dosing = text.indexOf("`individualize-dose`");
    const disagreement = text.indexOf("`agreement`");
    expect(dosing).toBeGreaterThanOrEqual(0);
    expect(disagreement).toBeGreaterThan(dosing);
    const step = text.slice(disagreement);
    expect(step).toMatch(/source, population and Dosing Range/);
    expect(step).toMatch(/never average/i);
    expect(step).toMatch(/the user (decides|chooses)/);
  });
});
