// Agent-proposed column mapping (M2-11, D35, D36) through the session API with
// core's real Tools: the Agent profiles the original file before import,
// proposes a mapping, the user corrects it, and the import runs with the
// corrected mapping only once the user has seen its de-identification preview
// and confirmed it. Nothing is written before that.
import { existsSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createRunner,
  DATASET_FILES,
  initProject,
  parseImportMapping,
  tools,
  type ImportDatasetPreview,
  type Project,
  type ToolRunner,
} from "@pkh/core";
import { afterEach, beforeEach, describe, expect, inject, test } from "vitest";
import type { ToolResultsMessage, TurnRequest } from "../../providers/index.ts";
import { loadPlaybooks } from "../../playbooks/index.ts";
import { openSession, type SessionEvent } from "../index.ts";
import { drain, scriptedConnection, type ScriptedTurn } from "./scripted.ts";

const playbookFolder = fileURLToPath(new URL("../../../../../playbooks/", import.meta.url));

/** Nominal and actual sampling times, and a hospital number the user decides to drop. */
const CSV = `Subject,Nominal Time (h),Actual Time (h),Conc (mg/L),Dose (mg),Hosp No
1,0,0,.,100,4829173
1,1,1.1,5.2,0,4829173
1,4,4.3,3.1,0,4829173
2,0,0,.,100,5937208
2,1,0.9,6.0,0,5937208
2,4,4.1,2.7,0,5937208
`;

let project: Project;
let runner: ToolRunner;
let file: string;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-agent-import-")));
  // Previews and import-dataset run in TypeScript; R starts only for profile-file.
  runner = createRunner();
  file = join(await mkdtemp(join(tmpdir(), "pkh-agent-import-src-")), "levels.csv");
  await writeFile(file, CSV);
});
afterEach(async () => {
  await runner.close();
});

function importCall(mapping: Record<string, string>, identifiers?: Record<string, string>) {
  return {
    name: "import-dataset",
    input: {
      file,
      origin: "patient-derived",
      mapping,
      units: { TIME: "h", DV: "mg/L", AMT: "mg" },
      route: "extravascular",
      ...(identifiers === undefined ? {} : { identifiers }),
    },
  };
}

const PROPOSED = { ID: "Subject", TIME: "Nominal Time (h)", DV: "Conc (mg/L)", AMT: "Dose (mg)" };
const CORRECTED = { ...PROPOSED, TIME: "Actual Time (h)" };

/** Nothing of the Dataset in the Project: no Dataset files and no import Run. */
function nothingImported(): boolean {
  return (
    !existsSync(join(project.root, DATASET_FILES.table)) &&
    !existsSync(join(project.root, DATASET_FILES.mapping))
  );
}

async function recordedToolNames(): Promise<string[]> {
  const runs = await readdir(join(project.root, "runs")).catch(() => []);
  const names: string[] = [];
  for (const id of runs.sort()) {
    const record = JSON.parse(await project.readText(`runs/${id}/run.json`)) as {
      tool: { name: string };
    };
    names.push(record.tool.name);
  }
  return names;
}

function lastResults(request: TurnRequest | undefined): ToolResultsMessage {
  const message = request?.messages.at(-1);
  if (message?.role !== "tool_results") throw new Error("The request does not end with results.");
  return message;
}

async function open(script: readonly ScriptedTurn[]) {
  const connection = scriptedConnection(script);
  const playbooks = await loadPlaybooks(playbookFolder);
  const session = openSession({ project, connection, runner, tools, playbooks });
  return { connection, session };
}

describe.runIf(inject("rAvailable"))("an import conversation", () => {
  test("the Agent proposes a mapping, the user corrects a column, and the import uses the correction once confirmed", async () => {
    const { connection, session } = await open([
      { toolCalls: [{ name: "read_playbook", input: { name: "import" } }] },
      { toolCalls: [{ name: "profile-file", input: { file } }] },
      {
        text: "From the Profile (Run 0001) I propose: ID = Subject, TIME = Nominal Time (h) in h, DV = Conc (mg/L) in mg/L, AMT = Dose (mg) in mg, dropping Actual Time (h). Hosp No looks like a hospital number: shall I drop it?",
      },
      { toolCalls: [importCall(CORRECTED, { "Hosp No": "drop", "Nominal Time (h)": "drop" })] },
      { text: "Imported, with TIME from Actual Time (h) (Run 0002)." },
    ]);

    const proposal = await drain(session, `Import ${file}. It is from our ward.`);
    expect(proposal.at(-1)).toEqual({ type: "turn_end", reason: "end" });
    // The Agent saw the pre-import Profile, never a value of the hospital numbers.
    const profiled = lastResults(connection.requests[2]).results[0]?.content ?? "";
    expect(profiled).toContain('"tool":"profile-file"');
    expect(profiled).toContain("Hosp No");
    expect(profiled).not.toContain("4829173");
    expect(nothingImported()).toBe(true);

    let preview: unknown;
    let importedBeforeAnswer: boolean | undefined;
    const events = await drain(
      session,
      "Use Actual Time (h) for TIME and drop the nominal times instead. Yes, drop Hosp No.",
      (event: SessionEvent) => {
        if (event.type !== "approval_requested") return;
        if (event.request.kind === "action") preview = event.request.preview;
        importedBeforeAnswer = !nothingImported();
        session.answer(event.id, { type: "allow" });
      },
    );
    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "end" });

    // The user saw the de-identification preview of exactly this import before anything was written.
    expect(importedBeforeAnswer).toBe(false);
    const shown = preview as ImportDatasetPreview;
    expect(shown.ready).toBe(true);
    expect(shown.changes).toContainEqual({
      column: "Hosp No",
      action: "dropped",
      detail: expect.stringContaining("your decision") as string,
    });
    expect(shown.dataset).toMatchObject({ subjects: 2, doses: 2, observations: 4 });

    // The import used the corrected mapping, and saved it with the Dataset.
    const saved = parseImportMapping(await project.readText(DATASET_FILES.mapping));
    expect(saved.mapping).toEqual(CORRECTED);
    expect(saved.identifiers).toEqual({ "Hosp No": "drop", "Nominal Time (h)": "drop" });
    expect(await recordedToolNames()).toEqual(["profile-file", "import-dataset"]);
  });
});

describe("before the user confirms an import", () => {
  test("a call whose preview is blocked goes back to the Agent with the reasons, without asking the user or recording anything", async () => {
    const { connection, session } = await open([
      { toolCalls: [importCall(PROPOSED)] },
      { text: "Hosp No looks like a hospital number. Shall I drop it?" },
    ]);
    const events = await drain(session, `Import ${file}.`);

    expect(events.filter((event) => event.type === "approval_requested")).toEqual([]);
    const finished = events.find((event) => event.type === "tool_call_finished");
    expect(finished).toMatchObject({ outcome: { kind: "not_run", reason: "blocked" } });
    const result = lastResults(connection.requests[1]).results[0];
    expect(result?.isError).toBe(true);
    expect(result?.content).toContain("Hosp No");
    expect(result?.content).toContain("Identifier");
    expect(result?.content).not.toContain("4829173");
    expect(nothingImported()).toBe(true);
    expect(await recordedToolNames()).toEqual([]);
  });

  test("a declined import writes nothing, and the Agent is told the user declined it", async () => {
    const { connection, session } = await open([
      { toolCalls: [importCall(PROPOSED, { "Hosp No": "drop", "Actual Time (h)": "drop" })] },
      { text: "Understood: nothing was imported." },
    ]);
    const events = await drain(session, `Import ${file}.`, (event) => {
      if (event.type === "approval_requested") session.answer(event.id, { type: "deny" });
    });

    const approval = events.find((event) => event.type === "approval_requested");
    expect(approval).toMatchObject({
      request: {
        kind: "action",
        preview: { ready: true, sourceFingerprint: expect.any(String) as string },
      },
    });
    expect(events.find((event) => event.type === "tool_call_finished")).toMatchObject({
      outcome: { kind: "not_run", reason: "declined" },
    });
    expect(lastResults(connection.requests[1]).results[0]?.content).toContain("declined");
    expect(nothingImported()).toBe(true);
    expect(await recordedToolNames()).toEqual([]);
  });

  test("an import whose file changed after the user saw its preview does not run", async () => {
    const { session } = await open([
      { toolCalls: [importCall(PROPOSED, { "Hosp No": "drop", "Actual Time (h)": "drop" })] },
      { text: "The file changed: nothing was imported." },
    ]);
    const events = await drain(session, `Import ${file}.`, (event) => {
      if (event.type !== "approval_requested") return;
      // The file changes while the user reads the preview.
      writeFileSync(file, CSV.replace("5.2", "52"));
      session.answer(event.id, { type: "allow" });
    });

    expect(events.find((event) => event.type === "tool_call_finished")).toMatchObject({
      outcome: { kind: "not_run", reason: "invalid" },
    });
    expect(nothingImported()).toBe(true);
    expect(await recordedToolNames()).toEqual([]);
  });

  test("a preview that fails goes back to the Agent as an error, without asking the user", async () => {
    const missing = join(tmpdir(), "pkh-no-such-folder", "levels.csv");
    const { session } = await open([
      {
        toolCalls: [
          { ...importCall(PROPOSED), input: { ...importCall(PROPOSED).input, file: missing } },
        ],
      },
      { text: "The file could not be read." },
    ]);
    const events = await drain(session, "Import my file.");

    expect(events.filter((event) => event.type === "approval_requested")).toEqual([]);
    expect(events.find((event) => event.type === "tool_call_finished")).toMatchObject({
      outcome: {
        kind: "not_run",
        reason: "invalid",
        message: expect.stringContaining("ENOENT") as string,
      },
    });
    expect(await recordedToolNames()).toEqual([]);
  });
});
