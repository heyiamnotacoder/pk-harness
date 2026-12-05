// A scripted NCA conversation through the real Tool runner with real R and the
// repository's Playbooks: the Agent loads the NCA Playbook before calling nca,
// and makes the same Run as calling the runner directly, which is what
// `pkh nca` does.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRunner, initProject, tools, type RunRecord, type ToolRunner } from "@pkh/core";
import { afterAll, describe, expect, inject, test } from "vitest";
import { loadPlaybooks } from "../../playbooks/index.ts";
import { openSession, type SessionEvent } from "../index.ts";
import { answering, drain, scriptedConnection } from "./scripted.ts";

const playbookFolder = fileURLToPath(new URL("../../../../../playbooks/", import.meta.url));

/** Theophylline, public; source in benchmarks/datasets/README.md. */
const theophylline = fileURLToPath(
  new URL("../../../../../benchmarks/datasets/theophylline.csv", import.meta.url),
);

describe.runIf(inject("rAvailable"))("an NCA conversation", () => {
  let runner: ToolRunner | undefined;
  afterAll(async () => {
    await runner?.close();
  });

  test("reads the NCA Playbook, then makes the same Run as running nca directly", async () => {
    const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-agent-nca-")));
    runner = createRunner();
    const connection = scriptedConnection([
      {
        toolCalls: [
          {
            name: "import-dataset",
            input: {
              file: theophylline,
              origin: "public",
              units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
            },
          },
        ],
      },
      { toolCalls: [{ name: "read_playbook", input: { name: "nca" } }] },
      { toolCalls: [{ name: "nca", input: {} }] },
      { text: "Run 0002 has Cmax, Tmax and AUClast for 12 subjects." },
    ]);
    const playbooks = await loadPlaybooks(playbookFolder);
    const session = openSession({ project, connection, runner, tools, playbooks });

    // The user confirms the import, which replaces the Project's Dataset.
    const events = await drain(
      session,
      "Import theophylline.csv and run an NCA.",
      answering(session, "allow"),
    );
    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "end" });

    // The system prompt lists the NCA Playbook; its text arrives only when read.
    const nca = playbooks.get("nca");
    if (nca === undefined) throw new Error("The repository has no NCA Playbook.");
    expect(connection.requests[0]?.system).toContain(`- nca: ${nca.description}`);
    expect(connection.requests[0]?.system).not.toContain(nca.text);
    const finished = (event: SessionEvent) =>
      event.type === "tool_call_finished" ? [event.name] : [];
    expect(events.flatMap(finished)).toEqual(["import-dataset", "read_playbook", "nca"]);
    const playbookResult = connection.requests[2]?.messages.at(-1);
    expect(playbookResult?.role === "tool_results" && playbookResult.results[0]?.content).toContain(
      nca.text,
    );
    expect(session.playbooksRead).toEqual([{ name: "nca", version: nca.version }]);

    const read = async (id: string): Promise<RunRecord> =>
      JSON.parse(await project.readText(`runs/${id}/run.json`)) as RunRecord;
    const byAgent = await read("0002");
    const direct = await runner.run(project, "nca", {});

    const comparable = ({
      tool,
      status,
      summary,
      input,
      output,
      versions,
      datasetFingerprint,
    }: RunRecord) => ({
      tool,
      status,
      summary,
      input,
      output,
      versions,
      datasetFingerprint,
    });
    expect(byAgent.status).toBe("succeeded");
    expect(comparable(byAgent)).toEqual(comparable(direct));

    // What the Agent was sent for the NCA is that Run's agentView.
    const ncaResult = connection.requests[3]?.messages.at(-1);
    expect(
      ncaResult?.role === "tool_results" && JSON.parse(ncaResult.results[0]?.content ?? ""),
    ).toEqual({
      run: "0002",
      tool: "nca",
      status: "succeeded",
      summary: direct.summary,
      result: tools.get("nca")?.agentView(direct.output),
    });
  });
});
